# Djamel FCA compatibility layer (FB Chat V2 transport)

This folder preserves DAVID's Djamel-specific helpers and is the required compatibility boundary between the Node.js bot and the new Python transport.

Facebook authentication, session storage, MQTT receive, E2EE text send/listen, normal text/file send, reactions, edit/unsend, thread metadata, pagination, group title/emoji/nickname/admin changes, typing indicators, and normal-thread read receipts are implemented through the bundled `fbchat-v2` library and `../fbchat_bridge.py`.

No DongDev FCA package is installed or imported. Unsupported operations fail explicitly: participant add/remove, group/profile image mutation, thread deletion, E2EE read receipts, and E2EE attachment upload. Keep bot commands calling this adapter rather than reaching around it to a second transport.
