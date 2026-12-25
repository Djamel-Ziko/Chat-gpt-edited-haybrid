/**
 * Djamel FCA compatibility utilities for DAVID, backed by fbchat-v2.
 * No DongDev FCA dependency is used. This module preserves the existing helper
 * surface while the transport itself is implemented by fbchat-v2 in Python.
 */
'use strict';
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const readline = require('readline');
const axios = require('axios');
const media = require('./lib/media');
const emitter = new EventEmitter();
let child, seq = 0, uid = '', loggedIn = false, sessionCookies = [];
const pending = new Map();
const threadInfoCache = new Map();
const messageContexts = new Map();
const typingTimers = new Map();
const ROOT = path.resolve(__dirname, '..');
const PYTHON = process.env.PYTHON || 'python3';
const RPC_TIMEOUT_CONFIG = Number(process.env.FBCHAT_RPC_TIMEOUT_MS || 90000);
const RPC_TIMEOUT_MS = Number.isFinite(RPC_TIMEOUT_CONFIG) && RPC_TIMEOUT_CONFIG >= 10000 ? Math.min(RPC_TIMEOUT_CONFIG, 300000) : 90000;
function rejectPending(error) {
  for (const [id, item] of pending) { clearTimeout(item.timer); item.reject(error); pending.delete(id); }
}

function startBridge() {
  if (child && child.exitCode === null) return;
  child = spawn(PYTHON, [path.join(ROOT, 'fbchat_bridge.py')], {
    cwd: ROOT, env: { ...process.env, PYTHONPATH: path.join(ROOT,'vendor','fbchat-v2','build') },
    stdio: ['pipe','pipe','inherit']
  });
  const current = child;
  current.on('error', error => { if (child !== current) return; child = null; loggedIn = false; rejectPending(new Error('تعذر تشغيل جسر fbchat-v2: ' + error.message)); emitter.emit('bridge-error', error); });
  const rl = readline.createInterface({ input: current.stdout });
  rl.on('line', line => {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (msg.event) { emitter.emit(msg.event, msg.data); return; }
    const p = pending.get(msg.id); if (!p) return;
    pending.delete(msg.id); clearTimeout(p.timer);
    msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error || 'fbchat-v2 error'));
  });
  current.on('exit', code => {
    if (child !== current) return;
    loggedIn = false;
    rejectPending(new Error('fbchat-v2 bridge exited (' + code + ')'));
    emitter.emit('bridge-exit', code);
  });
}
function rpc(method, args = {}) {
  startBridge();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('fbchat-v2 RPC timeout: ' + method)); }, RPC_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    pending.set(id, { resolve, reject, timer });
    try {
      child.stdin.write(JSON.stringify({ id, method, args }) + '\n', error => {
        if (!error) return;
        const item = pending.get(id);
        if (!item) return;
        pending.delete(id); clearTimeout(item.timer); reject(error);
      });
    } catch (error) { pending.delete(id); clearTimeout(timer); reject(error); }
  });
}
function callbackify(promise, cb) {
  if (typeof cb === 'function') promise.then(v=>cb(null,v),e=>cb(e));
  return promise;
}
function getThreadInfoCached(tid, cb) {
  const key = String(tid);
  const cached = threadInfoCache.get(key);
  const promise = cached && Date.now() - cached.ts < 60_000
    ? Promise.resolve(cached.value)
    : rpc('getThreadInfo', { threadID: key }).then(value => {
        threadInfoCache.set(key, { ts: Date.now(), value });
        return value;
      });
  return callbackify(promise, cb);
}


function parseCookieInput(raw) {
  if (!raw) return { cookies: [], raw: '' };
  const s = String(raw).trim();
  try {
    const parsed = JSON.parse(s);
    if (Array.isArray(parsed)) return { cookies: parsed.map(c=>({key:c.key||c.name,value:c.value||''})).filter(c=>c.key), raw:s };
    if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.cookies)) return { cookies: parsed.cookies.map(c=>({key:c.key||c.name,value:c.value||''})).filter(c=>c.key), raw:s };
      return { cookies:Object.entries(parsed).map(([key,value])=>({key,value:String(value)})),raw:s };
    }
  } catch {}
  const cookies=s.split(/;\s*/).map(x=>{const i=x.indexOf('=');return i>0?{key:x.slice(0,i).trim(),value:x.slice(i+1).trim()}:null;}).filter(Boolean);
  return {cookies,raw:s};
}
function cookiesToString(cookies) { return (cookies||[]).map(c=>`${c.key||c.name}=${c.value}`).join('; '); }
function hasMandatory(cookies) { const k=new Set((cookies||[]).map(c=>c.key||c.name)); return k.has('c_user')&&k.has('xs'); }
function calcTypingDelay(text) { const n=String(text||'').length; return Math.min(Math.max(Math.round(n*38),600),9000); }
async function simulateTyping(_api,_tid,ms) { await new Promise(r=>setTimeout(r,ms||1000)); }
function buildReplyHelper(api,event) {
  return {
    reply: async (msg,cb)=>{ await simulateTyping(api,event.threadID,calcTypingDelay(typeof msg==='string'?msg:msg?.body)); return api.sendMessage(msg,event.threadID,cb); },
    unsend:(mid,cb)=>api.unsendMessage(mid||event.messageID,cb),
    react:(emoji,mid,cb)=>api.setMessageReaction(emoji,mid||event.messageID,cb),
    send:(msg,tid,cb)=>api.sendMessage(msg,tid||event.threadID,cb)
  };
}

function login(cookieInput, opts, callback) {
  if (typeof opts === 'function') { callback=opts; opts={}; }
  opts=opts||{};
  const cookies = cookieInput || process.env.FB_COOKIES || '';
  const promise = rpc('login', {
    cookies: Array.isArray(cookies) ? cookies : String(cookies),
    email: opts.email || process.env.FB_EMAIL,
    password: opts.password || process.env.FB_PASSWORD,
    twofa: opts.twofa || process.env.FB_2FA
  }).then(result => {
    uid=String(result.uid||''); sessionCookies=Array.isArray(result.cookies)?result.cookies:[]; loggedIn=true;
    const api = {
      transport: 'fbchat-v2',
      getCurrentUserID:()=>uid, getUID:()=>uid,
      getAppState:()=>sessionCookies.slice(),
      sendMessage:(msg,tid,cb)=>{
        const body = typeof msg==='string'?msg:(msg?.body||'');
        const rawAttachment = msg && typeof msg==='object' ? msg.attachment : null;
        const attachments = Array.isArray(rawAttachment) ? rawAttachment : (rawAttachment ? [rawAttachment] : []);
        const attachmentPaths = attachments.map(item => typeof item === 'string' ? item : item?.path).filter(Boolean);
        if (attachments.length && attachmentPaths.length !== attachments.length) {
          const err = new Error('FB Chat V2 يحتاج مسار ملف فعلي للمرفق؛ stream غير المرتبط بملف غير مدعوم.');
          return callbackify(Promise.reject(err), cb);
        }
        const replyContext = msg?.replyToMessageID ? messageContexts.get(String(msg.replyToMessageID)) : null;
        const p=rpc('sendMessage',{body,threadID:String(tid),replyToMessageID:msg?.replyToMessageID,replyToSenderJid:replyContext?.senderJid,attachmentPaths});
        return callbackify(p,cb);
      },
      unsendMessage:(mid,cb)=>{ const ctx=messageContexts.get(String(mid)); return callbackify(rpc('unsendMessage',{messageID:String(mid),chatJid:ctx?.isE2EE ? ctx.chatJid : undefined}),cb); },
      setMessageReaction:(emoji,mid,cb)=>{ const ctx=messageContexts.get(String(mid)); return callbackify(rpc('setMessageReaction',{reaction:emoji,messageID:String(mid),chatJid:ctx?.isE2EE ? ctx.chatJid : undefined,senderJid:ctx?.isE2EE ? ctx.senderJid : undefined}),cb); },
      getUserInfo:(ids,cb)=>callbackify(rpc('getUserInfo',{userID:ids}),cb),
      getThreadInfo:getThreadInfoCached,
      getThreadInfoByID:getThreadInfoCached,
      getThreadList:(limit,cursor,tags,cb)=>callbackify(rpc('getThreadList',{limit,cursor,tags}),cb),
      setTitle:(title,tid,cb)=>callbackify(rpc('setTitle',{threadID:String(tid),title}),cb),
      changeThreadEmoji:(tid,emoji,cb)=>callbackify(rpc('setEmoji',{threadID:String(tid),emoji}),cb),
      changeNickname:(nickname,tid,userID,cb)=>callbackify(rpc('setNickname',{threadID:String(tid),userID:String(userID),nickname}),cb),
      addAdmin:(tid,userID,cb)=>callbackify(rpc('addAdmin',{threadID:String(tid),userID:String(userID)}),cb),
      removeAdmin:(tid,userID,cb)=>callbackify(rpc('removeAdmin',{threadID:String(tid),userID:String(userID)}),cb),
      editMessage:(mid,text,cb)=>{ const ctx=messageContexts.get(String(mid)); return callbackify(rpc('editMessage',{messageID:String(mid),text,chatJid:ctx?.isE2EE ? ctx.chatJid : undefined}),cb); },
      listenMqtt:(cb)=>{
        let connectedNotified=false;
        const normal=d=>{
          const mid=String(d.messageID||'');
          if(typeof cb==='function') cb(null,{...d,type:'message',senderID:String(d.senderID||d.userID||''),threadID:String(d.threadID||d.replyToID||''),messageID:mid,body:d.body||'',timestamp:d.timestamp||Date.now(),attachments:d.attachments?.url?[{type:'photo',url:d.attachments.url,id:d.attachments.id}]:[]});
        };
        const secret=d=>{
          const x=d?.data||d; const mid=String(x.id||''); const chatJid=String(x.chatJid||''); const senderJid=String(x.senderJid||x.senderId||'');
          if(mid){ messageContexts.set(mid,{chatJid,senderJid,isE2EE:true}); if(messageContexts.size>4096) messageContexts.delete(messageContexts.keys().next().value); }
          if(typeof cb==='function') cb(null,{type:'message',body:x.text||'',senderID:senderJid.split(':')[0].split('@')[0],senderJid,threadID:chatJid,messageID:mid,isE2EE:true,timestamp:x.timestamp||Date.now()});
        };
        const connection=state=>{
          emitter.emit('connection-state',state);
          if(!connectedNotified && String(state?.state||'').toLowerCase()==='connected') {
            connectedNotified=true;
            if(typeof cb==='function') cb(null,{type:'connection',connectionState:state});
          }
        };
        emitter.on('message',normal); emitter.on('e2ee',secret); emitter.on('connection',connection);
        rpc('startListener').catch(error=>{
          emitter.emit('bridge-error',error);
          if(!connectedNotified && typeof cb==='function') cb(error,null);
        });
        return ()=>{
          emitter.off('message',normal); emitter.off('e2ee',secret); emitter.off('connection',connection);
          for(const [key,timer] of typingTimers){ clearTimeout(timer); typingTimers.delete(key); }
          rpc('stopListener').catch(()=>{});
        };
      },
      listen:(cb)=>api.listenMqtt(cb),
      sendTypingIndicator:(threadID,cb)=>{
        const target=String(threadID);
        const start=(async()=>{
          let isGroup=false;
          if(!target.includes('@')) {
            try { const info=await getThreadInfoCached(target); isGroup=Boolean(info?.isGroup); } catch (_) {}
          }
          return rpc('sendTypingIndicator',{threadID:target,isTyping:true,isGroup});
        })();
        start.then(()=>{
          const previous=typingTimers.get(target); if(previous) clearTimeout(previous);
          const timer=setTimeout(()=>{
            rpc('sendTypingIndicator',{threadID:target,isTyping:false,isGroup}).catch(()=>{});
            typingTimers.delete(target);
          },3500);
          timer.unref?.(); typingTimers.set(target,timer);
        }).catch(()=>{});
        return callbackify(start,cb);
      },
      addUserToGroup:(userID,threadID,cb)=>callbackify(Promise.reject(new Error('FB Chat V2 source does not expose participant-add API; operation disabled rather than emulated unsafely.')),cb),
      removeUserFromGroup:(userID,threadID,cb)=>callbackify(Promise.reject(new Error('FB Chat V2 source does not expose participant-remove API; operation disabled rather than emulated unsafely.')),cb),
      changeGroupImage:(_stream,_threadID,cb)=>callbackify(Promise.reject(new Error('Group photo mutation is not exposed by this FB Chat V2 source.')),cb),
      setGroupImage:(_stream,_threadID,cb)=>callbackify(Promise.reject(new Error('Group photo mutation is not exposed by this FB Chat V2 source.')),cb),
      changeAvatar:(_stream,_a,_b,cb)=>callbackify(Promise.reject(new Error('Profile photo mutation is not exposed by this FB Chat V2 source.')),cb),
      deleteThread:(_threadID,cb)=>callbackify(Promise.reject(new Error('Thread deletion is not exposed by this FB Chat V2 source.')),cb),
      markAsRead:(threadID,cb)=>callbackify(rpc('markAsRead',{threadID:String(threadID),watermarkTimestamp:Date.now()}),cb),
      sendMessageHuman:async(msg,tid,cb)=>{await simulateTyping(api,tid,calcTypingDelay(msg?.body||msg));return api.sendMessage(msg,tid,cb);},
      getThreadInfoCached:(tid)=>getThreadInfoCached(tid),
      david: {
        sendPhoto: (url, caption, tid, options) => media.sendPhoto(api, url, caption, tid, options),
        sendVideo: (url, caption, tid, options) => media.sendVideo(api, url, caption, tid, options),
        sendAudio: (url, caption, tid, options) => media.sendAudio(api, url, caption, tid, options),
        sendFile: (url, filename, caption, tid, options) => media.sendFile(api, url, filename, caption, tid, options),
        sendMultiPhoto: (urls, caption, tid, options) => media.sendMultiPhoto(api, urls, caption, tid, options),
        sendFromSocial: (url, caption, tid, options) => media.sendFromSocial(api, url, caption, tid, options),
        cobaltDownload: media.cobaltDownload,
        downloadStream: media.downloadStream,
      },
      on:(event,fn)=>{emitter.on(event,fn);return api;},
      off:(event,fn)=>{emitter.off(event,fn);return api;},
      startE2EE:()=>rpc('startE2EE'),
      stopE2EE:()=>rpc('stopE2EE'),
      sendE2EEMessage:(chatJid,body,replyToID,replyToSenderJid)=>rpc('sendE2EEMessage',{chatJid,body,replyToID,replyToSenderJid})
    };
    return api;
  });
  if (typeof callback==='function') promise.then(api=>callback(null,api),err=>callback(err,null));
  return promise;
}

module.exports = { login, parseCookieInput, cookiesToString, hasMandatory, calcTypingDelay, simulateTyping, buildReplyHelper, getUA:()=> 'fbchat-v2', rotateUA:()=> 'fbchat-v2', emitter };

process.on('exit', () => { try { if (child && child.exitCode === null) child.kill('SIGTERM'); } catch (_) {} });
