---
name: threejs-3d-scenes
description: Builds stylized 3D scenes, lighting, materials, and smooth 3D camera moves inside Remotion using @remotion/three and Three.js.
---
# Three.js & Remotion 3D Scene Skill
When creating 3D animated Shorts or 3D background/character scenes in Remotion:
1. Use `@remotion/three` (`<ThreeCanvas>`) synchronized strictly to Remotion's `useCurrentFrame()` and `useVideoConfig()` (avoid `requestAnimationFrame` or `useFrame` clock drift).
2. Configure three-point stylized lighting (`ambientLight`, warm `directionalLight` with soft shadows, and colored `rim` `pointLight`) plus `meshStandardMaterial` or `meshToonMaterial` for crisp viral 3D aesthetics.
3. Animate `camera.position` and `camera.lookAt` smoothly using Remotion `interpolate()` and `spring()`.
4. Ensure headless rendering compatibility by keeping polygon counts lightweight and passing `--gl=angle` or `--gl=swiftshader` when rendering in CPU-only CI environments.
