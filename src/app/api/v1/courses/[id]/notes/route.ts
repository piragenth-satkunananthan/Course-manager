import { createNote, listNotes } from "@/server/data/notes";
import { withStudent } from "@/server/http/with-student";
import { NoteCreate } from "@/shared/schemas/note";

export const GET = withStudent({}, ({ studentId, id }) => listNotes(studentId, id));
export const POST = withStudent({ body: NoteCreate, status: 201 }, ({ studentId, id, body }) => createNote(studentId, id, body));
