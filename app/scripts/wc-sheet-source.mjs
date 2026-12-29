// A helper for the checks that read the connected-app approval sheet's source
// (not a suite). The sheet is src/components/WcApprovalSheet.tsx (its state,
// its quote effects, its approve handler and the choice of body) with the
// frame, the shared rows, the styles and one file per kind of request under
// src/components/wc-approval-sheet/, and src/wallet/wc-approval.ts, which holds
// the state of a request's quote and the rule that decides whether a quoted
// request may be approved (the provider uses both). A check that holds a
// statement of the sheet as text reads all of them, so a statement that moves
// from one of these files to another stays held.
//
// WC_SHEET_FILES lists them in a fixed order: the order in which the first
// code of each file stood in the sheet's one file before it was split (the
// sheet, the frame, the sent view, the connection request, the choice of body
// with the typed-data and regular-account bodies, the approval rule, the
// shared rows, the other bodies, the styles). A few pieces stood elsewhere in
// the one file (the identity banner after the bodies, now in the frame's
// file; the typed-data card after the identity banner, now in the typed-data
// body's file; Field and truncateHex just before the styles, now in the
// shared rows' file), so a check of the order of two statements that spans
// files holds only for the files' order, not for every piece. wcSheetText() joins their texts in that
// order. It throws when a file under the folder is not in the list (or one in
// the list is missing), so a new file of the sheet cannot leave the text the
// checks read.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_ROOT } from './source-query.mjs';

export const WC_SHEET_FOLDER = 'src/components/wc-approval-sheet/';

export const WC_SHEET_FILES = Object.freeze([
  'src/components/WcApprovalSheet.tsx',
  'src/components/wc-approval-sheet/frame.tsx',
  'src/components/wc-approval-sheet/SentView.tsx',
  'src/components/wc-approval-sheet/ProposalBody.tsx',
  'src/components/wc-approval-sheet/RequestBody.tsx',
  'src/components/wc-approval-sheet/TypedDataBody.tsx',
  'src/components/wc-approval-sheet/TransactionBody.tsx',
  'src/wallet/wc-approval.ts',
  'src/components/wc-approval-sheet/parts.tsx',
  'src/components/wc-approval-sheet/PersonalSignBody.tsx',
  'src/components/wc-approval-sheet/SmartAccountTxBody.tsx',
  'src/components/wc-approval-sheet/PermissionRequestBody.tsx',
  'src/components/wc-approval-sheet/styles.ts',
]);

/** The names of the files in the sheet's folder (none when it does not exist). */
const folderFiles = (root) => {
  const dir = join(root, WC_SHEET_FOLDER);
  return existsSync(dir) ? readdirSync(dir) : [];
};

/**
 * The files under the sheet's folder that the list does not name, and the
 * listed files that do not exist. `listFolder(root)` gives the names of the
 * folder's files (a check passes its own to show that an unlisted file is
 * found).
 */
export function wcSheetFileProblems(root = APP_ROOT, listFolder = folderFiles) {
  const present = listFolder(root).map((f) => `${WC_SHEET_FOLDER}${f}`);
  return [
    ...present.filter((f) => !WC_SHEET_FILES.includes(f)).map((f) => `${f} is not in WC_SHEET_FILES`),
    ...WC_SHEET_FILES.filter((f) => !existsSync(join(root, f))).map((f) => `${f} does not exist`),
  ];
}

/**
 * The sheet's source: every file of WC_SHEET_FILES, in that order, joined by a
 * blank line. `read(rel)` gives a file's text (by default from the app folder;
 * a check passes its own reader to read a mutated tree).
 */
export function wcSheetText(read = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8'), root = APP_ROOT) {
  const problems = wcSheetFileProblems(root);
  if (problems.length > 0) throw new Error(`the approval sheet's files: ${problems.join('; ')}`);
  return WC_SHEET_FILES.map((rel) => read(rel)).join('\n');
}
