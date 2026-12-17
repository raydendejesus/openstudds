// The 3D view of the lot. It shows the map only; scripts run in Roblox.
import * as THREE from './vendor/three.module.min.js';
import { OrbitControls } from './vendor/OrbitControls.js';

// Keys that fly the camera: forward, sideways, up.
const MOVES = { KeyW: [1, 0, 0], KeyS: [-1, 0, 0], KeyD: [0, 1, 0], KeyA: [0, -1, 0], KeyE: [0, 0, 1], Space: [0, 0, 1], KeyQ: [0, 0, -1] };
const ORBIT_LIMIT = Math.PI * .52, LOOK_LIMIT = Math.PI * .95;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const geo = {};
function wedge(corner) {
  // Roblox wedges slope up toward +Z; a corner wedge peaks at +X, -Z.
  const v = corner ? [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5], [.5, .5, -.5]] : [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5], [-.5, .5, .5], [.5, .5, .5]];
  const f = corner ? [[0, 1, 2], [0, 2, 3], [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0]] : [[0, 1, 2], [0, 2, 3], [3, 2, 5], [3, 5, 4], [0, 4, 5], [0, 5, 1], [0, 3, 4], [1, 5, 2]];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(f.flatMap((t) => t.flatMap((i) => v[i])), 3)); g.computeVertexNormals(); return g;
}
function shape(kind) {
  return geo[kind] ??= kind === 'Ball' ? new THREE.SphereGeometry(.5, 24, 16) : kind === 'Cylinder' ? new THREE.CylinderGeometry(.5, .5, 1, 28).rotateZ(Math.PI / 2) : kind === 'Wedge' ? wedge(false) : kind === 'CornerWedge' ? wedge(true) : new THREE.BoxGeometry(1, 1, 1);
}
const kindOf = (p) => (p.c === 'WedgePart' ? 'Wedge' : p.c === 'CornerWedgePart' ? 'CornerWedge' : p.s === 'Ball' || p.s === 'Cylinder' ? p.s : 'Block');
const LOOK = { Neon: 'neon', ForceField: 'glass', Glass: 'glass', Metal: 'metal', DiamondPlate: 'metal', Foil: 'metal', CorrodedMetal: 'metal', Ice: 'glass' };

export class World {
  constructor(canvas, onPick) {
    this.canvas = canvas; this.onPick = onPick; this.known = new Set(); this.meshes = []; this.falling = [];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(42, 1, .5, 6000);
    this.controls = new OrbitControls(this.camera, canvas); this.controls.maxPolarAngle = ORBIT_LIMIT; this.controls.mouseButtons.RIGHT = null; this.controls.enableDamping = !still; this.controls.maxDistance = 2500; this.reach = 0;
    this.controls.addEventListener('change', () => this.draw());
    this.sky = new THREE.HemisphereLight('#dff1fb', '#8aa07a', 1.7); this.sun = new THREE.DirectionalLight('#fff3d6', 2.3); this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -.0006; this.sun.shadow.normalBias = .12;
    this.scene.add(this.sky, this.sun, this.sun.target);
    this.mats = { plain: () => new THREE.MeshStandardMaterial({ roughness: .85 }), metal: () => new THREE.MeshStandardMaterial({ roughness: .42, metalness: .35 }), neon: () => new THREE.MeshBasicMaterial(), glass: () => new THREE.MeshStandardMaterial({ roughness: .15 }) };
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement); this.resize();
    let down = null; canvas.tabIndex = 0; canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; canvas.focus({ preventScroll: true }); if (e.button === 2) this.free(); });
    canvas.addEventListener('pointermove', (e) => { if (e.buttons & 2) this.look(e.movementX, e.movementY); });
    canvas.addEventListener('pointerup', (e) => { if (e.button === 0 && down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick(e); });
    this.keys = new Set(); this.fast = false;
    addEventListener('keydown', (e) => {
      this.fast = e.shiftKey;
      if (!MOVES[e.code] || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, dialog') || (e.code === 'Space' && e.target.closest?.('button, a')) || !this.visible()) return;
      e.preventDefault(); if (!this.keys.size) this.free(); this.keys.add(e.code); this.draw();
    });
    addEventListener('keyup', (e) => { this.fast = e.shiftKey; this.keys.delete(e.code); });
    addEventListener('blur', () => this.keys.clear());
  }
  visible() { return this.canvas.offsetParent !== null && document.getElementById('scripts').hidden; }
  // Before moving or looking around: stop spinning, allow looking up, and keep the turning point close in front.
  free() {
    const c = this.controls, ahead = this.camera.getWorldDirection(new THREE.Vector3());
    if (c.autoRotate) { c.autoRotate = false; document.querySelector('[data-view=spin]')?.setAttribute('aria-pressed', 'false'); }
    c.maxPolarAngle = LOOK_LIMIT;
    const reach = Math.min(c.getDistance(), Math.max(20, Math.abs(this.camera.position.y))); // measured before the point moves
    c.target.copy(this.camera.position).addScaledVector(ahead, reach);
  }
  look(dx, dy) {
    const offset = this.controls.target.clone().sub(this.camera.position), aim = new THREE.Spherical().setFromVector3(offset);
    aim.theta -= dx * .004; aim.phi = THREE.MathUtils.clamp(aim.phi + dy * .004, Math.PI - LOOK_LIMIT, LOOK_LIMIT);
    this.controls.target.copy(this.camera.position).add(offset.setFromSpherical(aim)); this.camera.lookAt(this.controls.target); this.draw();
  }
  fly(seconds) {
    let f = 0, s = 0, u = 0; for (const k of this.keys) { f += MOVES[k][0]; s += MOVES[k][1]; u += MOVES[k][2]; }
    const ahead = this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize(), side = new THREE.Vector3(-ahead.z, 0, ahead.x);
    const move = ahead.multiplyScalar(f).addScaledVector(side, s); move.y = Math.sign(u);
    // Faster the higher you are, so crossing a big map is quick and close-up moves stay gentle.
    const speed = THREE.MathUtils.clamp(Math.abs(this.camera.position.y), 30, 600) * (this.fast ? 3 : 1);
    move.normalize().multiplyScalar(speed * seconds); this.camera.position.add(move); this.controls.target.add(move);
  }
  aim(dir) { if (!this.center) return; this.controls.maxPolarAngle = ORBIT_LIMIT; this.controls.target.copy(this.center); this.camera.position.copy(this.center).add(dir.clone().multiplyScalar(this.r * 1.75)); this.controls.update(); this.draw(); }
  home() { this.aim(new THREE.Vector3(.85, .72, 1.1)); }
  top() { this.aim(new THREE.Vector3(0, 1.75, .001)); }
  spin() { this.controls.autoRotate = !this.controls.autoRotate; this.controls.autoRotateSpeed = 1.2; this.draw(); return this.controls.autoRotate; }
  photo(done) { this.renderer.render(this.scene, this.camera); this.canvas.toBlob(done, 'image/png'); }
  // Outlines one part, or draws one box around several.
  mark(p) {
    if (this.outline) { this.scene.remove(this.outline); this.outline.geometry.dispose(); this.outline.material.dispose(); this.outline = null; }
    const list = [p || []].flat();
    if (list.length) {
      let size = list[0].z, spot = list[0].p, turn = list[0].r || [0, 0, 0];
      if (list.length > 1) {
        const box = new THREE.Box3();
        for (const q of list) {
          const m = new THREE.Matrix4().compose(new THREE.Vector3(...q.p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(q.r || [0, 0, 0]).map(THREE.MathUtils.degToRad), 'YXZ')), new THREE.Vector3(...q.z));
          box.union(new THREE.Box3(new THREE.Vector3(-.5, -.5, -.5), new THREE.Vector3(.5, .5, .5)).applyMatrix4(m));
        }
        size = box.getSize(new THREE.Vector3()).toArray(); spot = box.getCenter(new THREE.Vector3()).toArray(); turn = [0, 0, 0];
      }
      this.outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...size.map((n) => n + .15))), new THREE.LineBasicMaterial({ color: '#ff3d7f' }));
      this.outline.position.set(...spot); this.outline.rotation.set(...turn.map(THREE.MathUtils.degToRad), 'YXZ'); this.scene.add(this.outline);
    }
    this.draw();
  }
  resize() { const w = this.canvas.parentElement.clientWidth, h = this.canvas.parentElement.clientHeight; if (!w || h < 80) return; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.draw(); }
  draw() { if (this.queued) return; this.queued = true; requestAnimationFrame((t) => { this.queued = false; this.frame(t); }); }
  frame(now) {
    if (this.keys?.size) this.fly(Math.min(.05, (now - (this.moved ?? now - 16)) / 1000));
    this.moved = this.keys?.size ? now : null;
    let more = this.controls.update() || this.controls.autoRotate;
    if (this.falling.length) {
      const m = new THREE.Matrix4();
      this.falling = this.falling.filter((f) => {
        const k = Math.min(1, Math.max(0, (now - f.t0) / 420)), y = (1 - k * k) * f.h; m.copy(f.m); m.elements[13] += y; f.mesh.setMatrixAt(f.i, m); f.mesh.instanceMatrix.needsUpdate = true; return k < 1;
      });
      more = true;
    }
    if (this.keys?.size) more = true;
    this.renderer.render(this.scene, this.camera); if (more) this.draw();
  }
  mood(l) {
    const t = l.ClockTime ?? 14, day = Math.max(0, Math.sin(((t - 6) / 12) * Math.PI)), warm = day > 0 && day < .45;
    const top = new THREE.Color(day === 0 ? '#22305a' : '#bfe2f5').lerp(new THREE.Color('#f6c79b'), warm ? .55 : 0);
    this.scene.background = top; this.sky.intensity = .75 + day * 1; this.sun.intensity = day === 0 ? .7 : 1 + day * 1.4; this.sun.color.set(day === 0 ? '#a9bdf0' : warm ? '#ffd09a' : '#fff3d6');
    return top;
  }
  show(parts, lighting, fresh) {
    for (const m of this.meshes) { this.scene.remove(m); m.material.dispose(); m.dispose(); } this.meshes = []; this.falling = [];
    const sky = this.mood(lighting || {}), groups = new Map(), box = new THREE.Box3(), M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p3 = new THREE.Vector3(), s3 = new THREE.Vector3(), all = new THREE.Box3();
    for (const p of parts) { if (p.t >= 1) continue; const look = LOOK[p.m] || 'plain', key = `${kindOf(p)}|${look}|${p.t ? p.t.toFixed(2) : 0}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(p); }
    const added = []; const now = performance.now();
    for (const [key, list] of groups) {
      const [kind, look, t] = key.split('|'), mat = this.mats[look](), mesh = new THREE.InstancedMesh(shape(kind), mat, list.length);
      const alpha = 1 - t; if (alpha < 1 || look === 'glass') { mat.transparent = true; mat.opacity = Math.max(.12, alpha * (look === 'glass' && alpha === 1 ? .75 : 1)); mat.depthWrite = false; }
      mesh.castShadow = look !== 'neon' && alpha > .6; mesh.receiveShadow = look !== 'neon'; mesh.userData = list;
      list.forEach((p, i) => {
        e.set(...(p.r || [0, 0, 0]).map(THREE.MathUtils.degToRad), 'YXZ'); q.setFromEuler(e);
        const z = p.s === 'Ball' ? Array(3).fill(Math.min(...p.z)) : p.s === 'Cylinder' ? [p.z[0], Math.min(p.z[1], p.z[2]), Math.min(p.z[1], p.z[2])] : p.z;
        M.compose(p3.set(...p.p), q, s3.set(...z)); mesh.setMatrixAt(i, M); mesh.setColorAt(i, new THREE.Color(p.k));
        const big = Math.max(...p.z); all.expandByPoint(p3.clone().addScalar(big * .5)); all.expandByPoint(p3.clone().addScalar(-big * .5)); if (big < 300) { const k = new THREE.Vector3().setScalar(big * .5); box.expandByPoint(p3.clone().add(k)); box.expandByPoint(p3.clone().sub(k)); }
        if (!fresh && !still && !this.known.has(p.id)) added.push({ mesh, i, m: M.clone(), y: p.p[1] });
      });
      mesh.frustumCulled = false; this.scene.add(mesh); this.meshes.push(mesh);
    }
    added.sort((a, b) => a.y - b.y); const gap = Math.min(22, 900 / (added.length || 1));
    added.forEach((a, n) => { a.t0 = now + n * gap; a.h = 46; const m = a.m.clone(); m.elements[13] += a.h; a.mesh.setMatrixAt(a.i, m); this.falling.push(a); });
    this.known = new Set(parts.map((p) => p.id)); this.mark(null);
    if (box.isEmpty()) box.expandByPoint(new THREE.Vector3());
    const ball = box.getBoundingSphere(new THREE.Sphere()), r = Math.max(45, ball.radius * .8) * Math.max(1, .95 / this.camera.aspect);
    this.center = ball.center.clone();
    // How far the whole map stretches, big ground and sea included, so all of it can be seen.
    const reach = all.isEmpty() ? 0 : all.getSize(new THREE.Vector3()).length();
    this.controls.maxDistance = Math.max(2500, reach * 1.5); this.camera.far = Math.max(6000, r * 30, this.controls.maxDistance * 3); this.camera.updateProjectionMatrix();
    this.scene.fog = new THREE.Fog(sky, Math.max(r * 6, reach * 2), Math.max(r * 16, reach * 5));
    this.sun.position.copy(ball.center).add(new THREE.Vector3(.55, 1, .35).multiplyScalar(r * 2)); this.sun.target.position.copy(ball.center); const c = this.sun.shadow.camera; Object.assign(c, { left: -r * 1.2, right: r * 1.2, top: r * 1.2, bottom: -r * 1.2, near: 1, far: r * 5 }); c.updateProjectionMatrix();
    if (fresh || Math.abs(r - (this.r || 0)) > (this.r || 1) * .3) { const aim = ball.center; this.controls.maxPolarAngle = ORBIT_LIMIT; this.controls.target.copy(aim); this.camera.position.copy(aim).add(new THREE.Vector3(.85, .72, 1.1).multiplyScalar(r * 1.75)); this.r = r; }
    this.draw();
  }
  pick(ev) {
    const b = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((ev.clientX - b.left) / b.width) * 2 - 1, -((ev.clientY - b.top) / b.height) * 2 + 1), this.camera);
    const hit = ray.intersectObjects(this.meshes)[0]; this.onPick(hit ? hit.object.userData[hit.instanceId] : null);
  }
}
