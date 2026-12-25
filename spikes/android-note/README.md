# Can the app edit a Note without losing anything? (#213)

A throwaway test, not part of the app. All Notes in it are made up.

- `website/` asks the website's own editor, in a browser, what each key does in each made-up Note (`notes.json`, `website.json`). `make-notes.ts` also has Notes with a shape that editor would never make; the phone opens those read-only.
- `OneField.kt`: the whole Note in Compose's formatted text field. **Loses things.**
- `Tree.kt` and `BlockEditor.kt`: one field for each block, with the Note's own JSON changed only where the Student types. **Loses nothing.** The field that has the cursor becomes the field of the paragraph the cursor goes to, so the next letter can't land in the old one.
- `BlockEditorTest.kt` types through the keyboard's connection on three screens: very tall, a phone's (360 x 640 dp), and what the open keyboard leaves of it (360 x 300 dp).

The result and what isn't proven are in `docs/designs/android-app.md`, "Writing Notes: the test".

```sh
export JAVA_HOME=$HOME/Android/jdk-21 ANDROID_HOME=$HOME/Android/Sdk
../../android/gradlew -p . --no-daemon --max-workers=2 :app:testDebugUnitTest    # about 3 minutes
# The same on Compose 1.13.1. It asks for SDK 37.1, so that check is switched off
../../android/gradlew -p . --no-daemon --max-workers=2 :app:testDebugUnitTest -PcomposeBom=2026.12.00 -x :app:checkDebugAarMetadata
# The website's side. <root> is any checkout with node_modules (Tiptap, esbuild, Playwright) installed
node website/run.mjs <root>                        # makes notes.json and website.json again
node website/run.mjs <root> app/build/made.json    # would the website take the Notes the tests made?
```
