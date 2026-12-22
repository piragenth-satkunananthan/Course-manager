# Message text is kept until its Semester is archived

Decision D1 (product owner, 2026-11-21). The text of every message from a linked group is stored, encrypted with `DATA_ENCRYPTION_KEY`, until the Semester it arrived in is archived; then it is erased. Messages from chats that aren't linked are dropped inside Baileys and never stored. Edits, corrections, Undo explanations and the Activity Log's source messages all need the text after the first read.

## Considered Options

- **Delete immediately after the AI reads it**: rejected. An edit or a delete arriving later couldn't be matched to what it changed, and the Activity Log couldn't show why a change was made.
- **Keep 72 hours**: rejected. Corrections and repeat announcements often come days later.

## Consequences

- The Class Representative pins a notice in each linked group saying messages are kept until the end of the Semester and processed by an AI service (ADR-0004).
- Archiving a Semester erases the text of its messages; a stored message keeps the Semester it arrived in, even when the Class Group moves to the next Semester (U14).
- **Class Files (M4; approved 2026-12-13):** the file and its text follow the same rule: text encrypted with `DATA_ENCRYPTION_KEY`, the file in private Blob storage, both erased when the Semester is archived (the stored file is recoverable for 7 more days, as for any Attachment). The Student can delete one sooner, with the same effect. The file's name, size and SHA-256 stay, so the Activity Log still shows what it changed. The notice in each Class Group must also say that files, including any marks lists, are read by an AI service and kept until the end of the Semester.
- **Message secrets (#158, 2026-12-14):** to read edits, the WhatsApp library keeps a 32-byte secret for each message of a linked group. It holds no text. The secret is encrypted; its row's name holds the group, the sender's WhatsApp ID and the message's id, as the library's other keys do. All are erased when any Semester is archived, when WhatsApp is unlinked, and with the account. None is stored for private chats.
- **Senders (#156, 2026-12-14):** each message keeps its sender's WhatsApp ids as keyed hashes, only to check that an edit or a delete comes from the same person. They differ from group to group, are never shown, exported, logged or sent to the AI, and are erased with the text. WhatsApp ids are no longer stored as names. The pinned notice needs no new wording for this: it already says messages are kept until the end of the Semester.
- Deleting the account deletes everything at once; backups age out within 7 days.
- The encryption key lives in the root-only `.env` on the VM, with an offline copy kept by the product owner; without it, restored message text can't be read.
