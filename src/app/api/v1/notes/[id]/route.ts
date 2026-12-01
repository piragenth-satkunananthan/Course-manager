import { deleteNote, getNote, updateNote } from "@/server/data/notes";
import { withStudent } from "@/server/http/with-student";
import { NoteUpdate } from "@/shared/schemas/note";

export const GET = withStudent({}, ({ studentId, id }) => getNote(studentId, id));
export const PATCH = withStudent({ body: NoteUpdate }, ({ studentId, id, body }) => updateNote(studentId, id, body));
export const DELETE = withStudent({}, ({ studentId, id }) => deleteNote(studentId, id));
