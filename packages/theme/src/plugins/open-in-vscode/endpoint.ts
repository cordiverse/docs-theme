/**
 * Path of the dev server endpoint that opens a file in VSCode. The request body is one of:
 * - `{ file }`, where `file` is the path of a page relative to `srcDir`;
 * - `{ url }`, where `url` is the GitHub URL of a line of a source file, such as the source
 *   link of an API entry, which opens the file of the local checkout of its source.
 */
export const OPEN_IN_VSCODE_ENDPOINT = '/__open-in-vscode'
