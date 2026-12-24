# Djamel FCA compatibility layer (FB Chat V2 transport)

This folder preserves DAVID's Djamel-specific helpers: cookie parsing, typing-delay/reply helpers, local media downloads, and the `api.david` convenience methods.

Facebook authentication, cookie-to-session conversion, MQTT receiving, E2EE, sending, attachment upload, reactions, unsend, and supported thread operations are implemented by the bundled `fbchat-v2` Python library through `../fbchat_bridge.py`.

No DongDev FCA package is installed or imported. Methods that do not exist in the supplied FB Chat V2 source (participant add/remove, profile/group image mutation, thread deletion, and read receipts) fail explicitly rather than silently pretending to work.
