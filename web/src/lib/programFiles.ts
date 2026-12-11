// Reading a program file picked on this device, and finding a cloud program by name.
// Shared by the Library, Compare, Drawing and Machines -> Send a program.

import { Program, listPrograms } from "./api";

/** Same cap as the server (vault::MAX_PROGRAM_BYTES), checked before upload. */
export const MAX_PROGRAM_BYTES = 2 * 1024 * 1024;

/** A program file as text. CNC files are ASCII; a file saved by an old Windows
 *  editor may be Windows-1252, which a UTF-8 decode would turn into "?" boxes —
 *  decoding it as 1252 instead lets the server name the exact character. */
export async function readProgramFile(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The program called `name` (any case), if the library has one. */
export async function findByName(shopId: number, name: string): Promise<Program | undefined> {
  const hits = await listPrograms(shopId, name);
  return hits.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
}
