// Three.js scene for Shadow Match: cubes in front of a wall, plus a canvas texture
// on the wall that shows the target outline and the live shadow. The shadow is not
// a shadow map: it is drawn from silhouette.js polygons, the same ones used to score.
import * as THREE from './vendor/three.min.js';
import { centroid, normalizeYaw, clampPitch } from './silhouette.js';

const RAD = Math.PI / 180;
const WALL_Z = -6;
const TEX = 512;
// Camera looks from above and slightly to one side, so object and shadow both show.
const VIEW_DIR = new THREE.Vector3(0.14, 0.9, 1).normalize();
const LOOK_AT = new THREE.Vector3(0, 0.3, WALL_Z * 0.45);
const FIT_RADIUS = 4.5;

export const PALETTE = {
  bg: '#eef0fa',
  wall: '#e4e7f6',
  floor: '#d6dbef',
  cube: '#5b7cff',
  edge: '#22223b',
  shadow: 'rgba(34, 34, 59, 0.62)',
  target: '#ff6b6b',
  targetFill: 'rgba(255, 107, 107, 0.14)',
  both: '#2ec4a0',
  missing: '#ffc23d',
  extra: '#ff6b6b',
};

export function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

function canvas2d(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

export class ShadowView {
  constructor(container, { extent, onContextLost }) {
    this.container = container;
    this.extent = extent;
    this.raf = 0;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      onContextLost?.();
    });
    container.append(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.bg);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c0de, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(3, 6, 8);
    scene.add(sun);
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);

    // Static set: wall and floor.
    this.staticParts = [];
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), new THREE.MeshBasicMaterial({ color: PALETTE.wall }));
    wall.position.set(0, 8, WALL_Z - 0.02);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), new THREE.MeshBasicMaterial({ color: PALETTE.floor }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -extent - 0.4, WALL_Z + 20);
    scene.add(wall, floor);
    this.staticParts.push(wall, floor);

    // The wall "screen": target outline + live shadow, drawn in 2D.
    this.wallCanvas = canvas2d(TEX);
    this.wallCtx = this.wallCanvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.wallCanvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(2 * extent, 2 * extent),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false }),
    );
    screen.position.set(0, 0, WALL_Z);
    scene.add(screen);
    this.staticParts.push(screen);

    this.object = null;
    this.targetFill = canvas2d(TEX);
    this.targetOutline = canvas2d(TEX);
    this.diffCanvas = null;
    this.resize();
  }

  // ---------- object ----------

  setPuzzle(cubes, targetPolygons) {
    this.disposeObject();
    const c = centroid(cubes);
    const group = new THREE.Group();
    const box = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(box);
    const material = new THREE.MeshLambertMaterial({ color: PALETTE.cube });
    const lineMaterial = new THREE.LineBasicMaterial({ color: PALETTE.edge });
    for (const cube of cubes) {
      const mesh = new THREE.Mesh(box, material);
      const line = new THREE.LineSegments(edges, lineMaterial);
      mesh.position.set(cube[0] - c[0], cube[1] - c[1], cube[2] - c[2]);
      line.position.copy(mesh.position);
      group.add(mesh, line);
    }
    // Shared per object, disposed together in disposeObject().
    group.userData.disposables = [box, edges, material, lineMaterial];
    this.scene.add(group);
    this.object = group;
    this.drawTargetLayers(targetPolygons);
  }

  setRotation(yaw, pitch) {
    if (!this.object) return;
    this.object.rotation.set(clampPitch(pitch) * RAD, normalizeYaw(yaw) * RAD, 0, 'XYZ');
    this.requestRender();
  }

  disposeObject() {
    if (!this.object) return;
    this.scene.remove(this.object);
    for (const d of this.object.userData.disposables) d.dispose();
    this.object = null;
  }

  // ---------- wall ----------

  tracePolygons(ctx, polygons) {
    const E = this.extent;
    const k = TEX / (2 * E);
    ctx.beginPath();
    for (const poly of polygons) {
      poly.forEach(([x, y], i) => {
        const px = (x + E) * k;
        const py = (E - y) * k;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      });
      ctx.closePath();
    }
  }

  drawTargetLayers(polygons) {
    const fill = this.targetFill.getContext('2d');
    fill.clearRect(0, 0, TEX, TEX);
    this.tracePolygons(fill, polygons);
    fill.fillStyle = PALETTE.targetFill;
    fill.fill();

    // Outline of the union: stroke every polygon, then cut away all interiors.
    const out = this.targetOutline.getContext('2d');
    out.globalCompositeOperation = 'source-over';
    out.clearRect(0, 0, TEX, TEX);
    this.tracePolygons(out, polygons);
    out.lineJoin = 'round';
    out.lineWidth = 9;
    out.strokeStyle = PALETTE.target;
    out.stroke();
    out.globalCompositeOperation = 'destination-out';
    out.fill();
    out.globalCompositeOperation = 'source-over';
  }

  drawShadow(polygons) {
    const ctx = this.wallCtx;
    ctx.clearRect(0, 0, TEX, TEX);
    ctx.drawImage(this.targetFill, 0, 0);
    this.tracePolygons(ctx, polygons);
    ctx.fillStyle = PALETTE.shadow;
    ctx.fill(); // nonzero: overlapping cubes don't double the darkness
    ctx.drawImage(this.targetOutline, 0, 0);
    this.texture.needsUpdate = true;
    this.requestRender();
  }

  // After Lock: the scoring grid itself, coloured by overlap / missing / extra.
  drawDiff(targetMask, shadowMask, size) {
    if (!this.diffCanvas || this.diffCanvas.width !== size) this.diffCanvas = canvas2d(size);
    const dctx = this.diffCanvas.getContext('2d');
    const img = dctx.createImageData(size, size);
    const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const colors = { both: rgb(PALETTE.both), missing: rgb(PALETTE.missing), extra: rgb(PALETTE.extra) };
    for (let i = 0; i < targetMask.length; i++) {
      const t = targetMask[i], s = shadowMask[i];
      const col = t && s ? colors.both : t ? colors.missing : s ? colors.extra : null;
      if (!col) continue;
      img.data.set([...col, 255], i * 4);
    }
    dctx.putImageData(img, 0, 0);
    const ctx = this.wallCtx;
    ctx.clearRect(0, 0, TEX, TEX);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.diffCanvas, 0, 0, TEX, TEX);
    this.texture.needsUpdate = true;
    this.requestRender();
  }

  // ---------- rendering ----------

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const cam = this.camera;
    cam.aspect = w / h;
    // Fit a sphere around object + shadow, whichever field of view is narrower.
    const vfov = cam.fov * RAD;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * cam.aspect);
    const dist = FIT_RADIUS / Math.sin(Math.min(vfov, hfov) / 2);
    cam.position.copy(LOOK_AT).addScaledVector(VIEW_DIR, dist);
    cam.lookAt(LOOK_AT);
    cam.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.renderer.render(this.scene, this.camera);
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.disposeObject();
    for (const part of this.staticParts) {
      part.geometry.dispose();
      part.material.dispose();
    }
    this.texture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
