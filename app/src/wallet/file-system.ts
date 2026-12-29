/**
 * The app's one way to the device's file system: the only file under src
 * that imports expo-file-system (check-records-backup.mjs holds the rule). It
 * re-exports the three names of expo-file-system 57.0.7's object API that the
 * app uses (File, Directory, Paths), unchanged: the callers get the package's
 * own classes and object, so every argument, option, result and failure is
 * the package's, and nothing is added here. A new use of the file system
 * therefore shows up as a new importer of this file.
 *
 * What goes through it: the files the wallet writes in the app's cache
 * directory to hand to the share sheet (the recovery and multi-signature
 * record files, the records backup and the Activity and portfolio exports,
 * through shareTextFile in components/RecordFileActions.tsx; the
 * subscription key file, through components/SubscriptionKeyHandover.tsx),
 * which are deleted after the sheet closes, and the files the user picks to
 * import (a record file, the records backup), which are read and, when they
 * are the picker's cache copy, deleted.
 */
export { Directory, File, Paths } from 'expo-file-system';
