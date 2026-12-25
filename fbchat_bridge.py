#!/usr/bin/env python3
"""JSON-lines adapter: DAVID Node runtime -> fbchat-v2 (async Python API)."""
from __future__ import annotations
import asyncio, json, os, sys, signal, threading, time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
# fbchat-v2 is installed from the vendored source by Docker/Render build.
from fbchat_v2 import dataGetHome, listeningEvent, listeningE2EEEvent, ReconnectPolicy, SendAPI
from fbchat_v2._core._facebookLogin import loginFacebook
from fbchat_v2._messaging import _unsend, _reactions, _attachments

session: dict[str, Any] | None = None
listener = None
listener_task: asyncio.Task | None = None
listener_pump_task: asyncio.Task | None = None
e2ee_listener = None
e2ee_task: asyncio.Task | None = None
send_api = SendAPI()
write_lock = threading.Lock()
JSON_OUT = sys.stdout
# Keep third-party library diagnostics off the JSON-RPC stdout channel.
sys.stdout = sys.stderr


def emit(obj: dict[str, Any]) -> None:
    with write_lock:
        JSON_OUT.write(json.dumps(obj, ensure_ascii=False, default=str) + "\n")
        JSON_OUT.flush()


def cookie_string(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        pairs=[]
        for c in value:
            if isinstance(c, dict):
                k=c.get('key') or c.get('name'); v=c.get('value')
                if k and v is not None: pairs.append(f"{k}={v}")
        return '; '.join(pairs)
    if isinstance(value, dict):
        if isinstance(value.get('cookies'), list): return cookie_string(value['cookies'])
        return '; '.join(f'{k}={v}' for k,v in value.items() if isinstance(v,(str,int)))
    return ''


async def authenticate(args: dict[str, Any]) -> dict[str, Any]:
    global session
    from fbchat_v2._core._session_config import open_session_storage
    storage = open_session_storage(create_key=True)
    cookies = cookie_string(args.get('cookies') or os.getenv('FB_COOKIES'))
    if not cookies and (args.get('email') or os.getenv('FB_EMAIL')):
        email = str(args.get('email') or os.getenv('FB_EMAIL') or '')
        password = str(args.get('password') or os.getenv('FB_PASSWORD') or '')
        twofa = str(args.get('twofa') or os.getenv('FB_2FA') or '')
        if not email or not password:
            raise ValueError('FB_EMAIL وFB_PASSWORD مطلوبان لتسجيل الدخول.')
        result = await loginFacebook(email, password, twofa or None).main()
        success = result.get('success') if isinstance(result,dict) else None
        if not isinstance(success,dict):
            err = (result or {}).get('error', {}) if isinstance(result,dict) else {}
            raise RuntimeError(str(err.get('description') or err.get('title') or 'Facebook login failed'))
        cookies = cookie_string(success.get('cookiesKey-ValueList')) or str(success.get('setCookies') or '')
    if cookies:
        storage.save(cookies)
    # If no new cookie/credentials were supplied, FB Chat V2 restores its own
    # encrypted session and key from the persistent Render disk.
    session = await dataGetHome(storage=storage)
    if not session:
        raise RuntimeError('FB Chat V2 لم تستطع إنشاء الجلسة. تحقق من الكوكيز أو بيانات الحساب.')
    state_dir = Path(os.getenv('FBCHAT_STATE_DIR') or (ROOT / '.state'))
    state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    try: os.chmod(state_dir, 0o700)
    except OSError: pass
    from fbchat_v2._core._utils import parse_cookie_string
    cookie_items = [{'key':k,'value':v,'domain':'.facebook.com','path':'/'} for k,v in parse_cookie_string(session.get('cookieFacebook','')).items()]
    return {'uid': str(session.get('FacebookID') or ''), 'cookies': cookie_items, 'authenticated': True, 'library': 'fbchat-v2'}


async def start_listener() -> None:
    global listener, listener_task, listener_pump_task
    if session is None: raise RuntimeError('Not authenticated')
    if listener_task and not listener_task.done(): return
    def state_cb(state: dict[str, Any]) -> None: emit({'event':'connection', 'data':state})
    listener = listeningEvent(session, reconnect_policy=ReconnectPolicy(), on_connection_state=state_cb)
    async def consume():
        await listener.connect_mqtt()
    listener_task = asyncio.create_task(consume())
    async def pump():
        while listener_task and not listener_task.done():
            item = await listener.get_message(timeout=1)
            if item: emit({'event':'message', 'data':item})
    listener_pump_task = asyncio.create_task(pump())


async def start_e2ee(*, require_e2ee: bool = True) -> None:
    global e2ee_listener, e2ee_task
    if session is None: raise RuntimeError('Not authenticated')
    if e2ee_task and not e2ee_task.done():
        ready = await asyncio.to_thread(
            e2ee_listener.wait_until_connected,
            e2ee_listener.startup_timeout,
            require_e2ee=require_e2ee,
        )
        if not ready: raise TimeoutError('FB Chat V2 listener is not ready yet.')
        return
    if e2ee_task and e2ee_task.done():
        try: e2ee_task.result()
        except Exception: pass
        e2ee_task = None; e2ee_listener = None
    def receive(evt: dict[str, Any]) -> None:
        if evt.get('type') == 'e2eeMessage': emit({'event':'e2ee', 'data':evt})
    state_dir = Path(os.getenv('FBCHAT_STATE_DIR') or (ROOT / '.state'))
    state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    try: os.chmod(state_dir, 0o700)
    except OSError: pass
    e2ee_listener = listeningE2EEEvent(
        session,
        reconnect_policy=ReconnectPolicy(),
        device_path=str(state_dir / 'e2ee-device.json'),
        e2ee_memory_only=False,
    )
    e2ee_listener.on_message(receive)
    e2ee_task = asyncio.create_task(e2ee_listener.connect_mqtt())
    try:
        ready = await asyncio.to_thread(
            e2ee_listener.wait_until_connected,
            e2ee_listener.startup_timeout,
            require_e2ee=True,
        )
        if not ready:
            if e2ee_task.done(): e2ee_task.result()
            raise TimeoutError('FB Chat V2 listener did not become ready.')
    except Exception:
        try: e2ee_listener.stop()
        except Exception: pass
        if e2ee_task and not e2ee_task.done(): e2ee_task.cancel()
        e2ee_task = None; e2ee_listener = None
        raise


async def dispatch(method: str, args: dict[str, Any]) -> Any:
    global session, listener_task, listener_pump_task, listener, e2ee_task, e2ee_listener
    if method == 'login': return await authenticate(args)
    if method == 'startListener': await start_listener(); return {'started':True}
    if method == 'stopListener':
        if listener_pump_task and not listener_pump_task.done(): listener_pump_task.cancel()
        if listener:
            try: await listener.disconnect()
            except Exception: pass
        if listener_task and not listener_task.done(): listener_task.cancel()
        if e2ee_task and not e2ee_task.done(): e2ee_task.cancel()
        if e2ee_listener:
            try: e2ee_listener.stop()
            except Exception: pass
        e2ee_task = None; e2ee_listener = None
        listener_task=None; listener_pump_task=None; listener=None
        return {'stopped':True}
    if method == 'startE2EE': await start_e2ee(); return {'started':True}
    if method == 'stopE2EE':
        if e2ee_task and not e2ee_task.done(): e2ee_task.cancel()
        if e2ee_listener:
            try: e2ee_listener.stop()
            except Exception: pass
        e2ee_task = None; e2ee_listener = None
        return {'stopped': True}
    if session is None: raise RuntimeError('Not authenticated')
    if method == 'sendMessage':
        body=args.get('body',''); tid=str(args.get('threadID') or '')
        if '@' in tid:
            if args.get('attachmentPaths'):
                raise RuntimeError('إرسال المرفقات داخل E2EE غير متاح عبر واجهة المكتبة الحالية.')
            if not e2ee_listener or (e2ee_task and e2ee_task.done()): await start_e2ee()
            return await e2ee_listener.send_e2ee_message(tid, str(body), str(args.get('replyToMessageID') or ''), str(args.get('replyToSenderJid') or ''))
        attachment_records = []
        for file_path in (args.get('attachmentPaths') or []):
            uploaded = await _attachments.func(str(file_path), session)
            if not uploaded or not uploaded.get('attachmentID'):
                raise RuntimeError('FB Chat V2 attachment upload failed')
            attachment_records.append(uploaded)
        if len({item.get('typeAttachment') for item in attachment_records}) > 1:
            raise RuntimeError('FB Chat V2 sender requires attachments in one type per message.')
        attachment_type = attachment_records[0].get('typeAttachment') if attachment_records else None
        attachment_ids = [item.get('attachmentID') for item in attachment_records] if len(attachment_records) > 1 else (attachment_records[0].get('attachmentID') if attachment_records else None)
        result=await send_api.send(session, str(body), tid, typeAttachment=attachment_type, attachmentID=attachment_ids, replyMessage=bool(args.get('replyToMessageID')), messageID=args.get('replyToMessageID'))
        if result.get('error'): raise RuntimeError(str(result.get('payload',{}).get('error-description') or 'Send failed'))
        payload=result.get('payload') or {}
        return {'messageID':str(payload.get('messageID') or payload.get('message_id') or ''), 'result':result}
    if method == 'unsendMessage':
        if args.get('chatJid'):
            if not e2ee_listener or (e2ee_task and e2ee_task.done()): await start_e2ee()
            return await e2ee_listener.actions.unsend_e2ee_message(str(args['chatJid']), str(args.get('messageID') or ''))
        result=await _unsend.func(str(args.get('messageID') or ''), session)
        if result.get('error'): raise RuntimeError(str(result.get('messages') or 'Unsend failed'))
        return result
    if method == 'setMessageReaction':
        if args.get('chatJid'):
            if not e2ee_listener or (e2ee_task and e2ee_task.done()): await start_e2ee()
            return await e2ee_listener.actions.send_e2ee_reaction(str(args['chatJid']), str(args.get('messageID') or ''), str(args.get('senderJid') or ''), str(args.get('reaction') or '👍'))
        await _reactions.func(session, 'add', str(args.get('messageID') or ''), str(args.get('reaction') or '👍'))
        return {'success':True}
    if method == 'sendTypingIndicator':
        if not e2ee_listener or (e2ee_task and e2ee_task.done()): await start_e2ee(require_e2ee=False)
        else: await start_e2ee(require_e2ee=False)
        target = str(args.get('threadID') or '')
        is_typing = bool(args.get('isTyping', True))
        if '@' in target:
            return await e2ee_listener.actions.send_e2ee_typing(target, is_typing)
        if not target.isdigit() or int(target) <= 0:
            raise ValueError('threadID must be a positive numeric ID or E2EE chat JID.')
        return await e2ee_listener.actions.send_typing_indicator(
            int(target), is_typing, is_group=bool(args.get('isGroup', False)), thread_type=1
        )
    if method == 'markAsRead':
        target = str(args.get('threadID') or '')
        if '@' in target:
            raise NotImplementedError('Read receipts are not supported for E2EE threads by this FB Chat V2 API.')
        if not target.isdigit() or int(target) <= 0:
            raise ValueError('threadID must be a positive numeric ID.')
        await start_e2ee(require_e2ee=False)
        watermark = args.get('watermarkTimestamp') or int(time.time() * 1000)
        return await e2ee_listener.actions.mark_read(int(target), int(watermark))
    if method == 'sendE2EEMessage':
        if not e2ee_listener or (e2ee_task and e2ee_task.done()): await start_e2ee()
        return await e2ee_listener.send_e2ee_message(str(args['chatJid']), str(args.get('body') or ''), str(args.get('replyToID') or ''), str(args.get('replyToSenderJid') or ''))
    if method == 'getCurrentUserID': return str(session.get('FacebookID') or '')
    if method == 'getAppState':
        from fbchat_v2._core._utils import parse_cookie_string
        return [{'key':k,'value':v,'domain':'.facebook.com','path':'/'} for k,v in parse_cookie_string(session.get('cookieFacebook','')).items()]
    if method == 'getUserInfo':
        from fbchat_v2._features._facebook import _get_user_info
        user_ids=args.get('userID')
        if isinstance(user_ids, list):
            records=await asyncio.gather(*[_get_user_info.func(session, str(uid)) for uid in user_ids])
            return {str(uid): {'name': record.get('nameUser'), **record} for uid, record in zip(user_ids, records) if isinstance(record,dict) and not record.get('error')}
        uid=str(user_ids or '')
        record=await _get_user_info.func(session, uid)
        return {uid: {'name': record.get('nameUser'), **record}} if isinstance(record,dict) and not record.get('error') else {uid: record}
    if method in ('getThreadInfo','getThreadList'):
        from fbchat_v2._features._thread import _all_thread_data as threads_api
        limit = 50
        cursor = None
        tags = ['INBOX']
        if method == 'getThreadList':
            try:
                limit = int(args.get('limit') or 50)
            except (TypeError, ValueError):
                raise ValueError('Thread list limit must be an integer from 1 to 50.')
            cursor = args.get('cursor')
            requested_tags = args.get('tags')
            if isinstance(requested_tags, list) and requested_tags:
                tags = requested_tags
        result=await threads_api.func(session, limit=limit, before=cursor, tags=tags)
        batch=threads_api._parse_graphqlbatch_response(result.get('dataGet','{}'))
        nodes=threads_api._message_threads(batch).get('nodes')
        records=[]
        for thread_id, thread in threads_api._iter_threads(nodes):
            participants=thread.get('all_participants') or {}
            edges=participants.get('edges') or []
            participant_ids=[]
            for edge in edges:
                node=(edge or {}).get('node') or {}
                actor=node.get('messaging_actor') or {}
                actor_id=actor.get('id')
                if actor_id is not None: participant_ids.append(str(actor_id))
            admins=[]
            for admin in thread.get('thread_admins') or []:
                admin_id=(admin or {}).get('id') if isinstance(admin,dict) else None
                if admin_id is not None: admins.append(str(admin_id))
            last_message = thread.get('last_message') or {}
            last_nodes = last_message.get('nodes') or []
            timestamp = None
            if last_nodes and isinstance(last_nodes[0], dict):
                timestamp = last_nodes[0].get('timestamp_precise')
            if timestamp is None:
                timestamp = thread.get('updated_time_precise') or thread.get('timestamp')
            records.append({'threadID':str(thread_id),'id':str(thread_id),'name':thread.get('name') or '', 'threadName':thread.get('name') or '', 'participantIDs':participant_ids,'adminIDs':admins,'emoji':(thread.get('customization_info') or {}).get('emoji'), 'isGroup':len(participant_ids)>2, 'timestamp':timestamp})
        if method == 'getThreadList': return records[:limit]
        wanted=str(args.get('threadID'))
        for record in records:
            if record['threadID']==wanted: return record
        raise ValueError('Thread not found in FB Chat V2 thread list')
    if method in ('setTitle','setEmoji','setNickname','addAdmin','removeAdmin'):
        from fbchat_v2._features._thread import _changeNameThread, _changeEmoji, _changeNickname, _addAdmin
        tid=str(args.get('threadID') or '')
        if method == 'setTitle': result = await _changeNameThread.func(session, tid, str(args.get('title') or ''))
        elif method == 'setEmoji': result = await _changeEmoji.func(session, tid, str(args.get('emoji') or ''))
        elif method == 'setNickname': result = await _changeNickname.func(session, tid, str(args.get('userID') or ''), str(args.get('nickname') or ''))
        else: result = await _addAdmin.func(session, tid, str(args.get('userID') or ''), method == 'addAdmin')
        if isinstance(result, dict) and str(result.get('status', '')).lower() == 'error':
            raise RuntimeError(str(result.get('message') or result))
        return result
    if method == 'editMessage':
        if args.get('chatJid'):
            if not e2ee_listener or (e2ee_task and e2ee_task.done()): await start_e2ee()
            return await e2ee_listener.actions.edit_e2ee_message(str(args['chatJid']), str(args.get('messageID') or ''), str(args.get('text') or ''))
        from fbchat_v2._messaging import _editMessage
        return await _editMessage.func(session, str(args.get('messageID') or ''), str(args.get('text') or ''))
    raise NotImplementedError(f'API غير مرحّلة بعد إلى fbchat-v2: {method}')


async def main():
    loop = asyncio.get_running_loop()
    while True:
        line = await asyncio.to_thread(sys.stdin.readline)
        if not line: break
        try:
            req=json.loads(line); rid=req.get('id'); method=str(req.get('method')); args=req.get('args') or {}
            try:
                result=await dispatch(method,args)
                emit({'id':rid,'ok':True,'result':result})
            except Exception as exc:
                emit({'id':rid,'ok':False,'error':f'{type(exc).__name__}: {exc}'})
        except Exception as exc:
            emit({'id':None,'ok':False,'error':f'Invalid request: {type(exc).__name__}'})
    for task in (listener_pump_task, listener_task, e2ee_task):
        if task and not task.done(): task.cancel()
    if listener:
        try: await listener.disconnect()
        except Exception: pass
    if e2ee_listener:
        try: e2ee_listener.stop()
        except Exception: pass

if __name__ == '__main__':
    try: asyncio.run(main())
    except KeyboardInterrupt: pass
