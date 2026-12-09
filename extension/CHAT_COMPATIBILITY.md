# Chat compatibility

Google Chat (including Gmail Chat) and WhatsApp Web keep their existing chat tools. The extension also includes experimental chat adapters for Microsoft Teams Web, Slack Web, Messenger (including Facebook Messages), Zalo Web, Telegram Web (A and K), and Discord Web.

On the new sites, Chippi offers manual message translation and tools to rewrite or translate a draft where it recognizes the message body or composer. Draft results can be copied, not inserted directly. Opening the panel or typing does not trigger a paid AI call. Reply suggestions are available only when Chippi can identify both the composer's conversation and the message authors. Slack and Discord do not provide verified author signals to these adapters yet, so their reply suggestions are unavailable.

## Before publishing a Store update

- Test an unpacked production build while signed in to each site. Verify message translation, draft tools, and reply suggestions where offered. Check channel switching, threads, search, and other non-chat editors. The automated tests use synthetic DOM fixtures, not live sessions.
- Review the new content-script site permissions and update the Store listing and permission justification to reflect the integrations that passed live testing. Do not widen `host_permissions` or `externally_connectable` for these adapters; calls still go through the existing Chippi background service.
