---
name: render-qa-tester
description: Verifies Remotion compositions by rendering test still frames and running syntax/type checks before committing or pushing.
---
# Render QA & Self-Testing Skill
Before concluding any Remotion visual, caption, 2D vector, or 3D scene update:
1. Run `node --check scripts/build-batch.mjs` and `npx tsc --noEmit` to catch syntax or TypeScript errors.
2. Render 2–3 representative preview frames (e.g., an opening hook frame and a mid-story caption frame) using `npx remotion still` into a temporary path, inspect them visually to verify captions do not overlap or clip off-screen, and remove temporary test PNGs afterward.
