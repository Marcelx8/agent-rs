// The 3D stage: loads a model, lights it, and answers what's in it. Drawn only
// when something moves, so an open model costs nothing while you read.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import dracoJs from "three/addons/libs/draco/gltf/draco_wasm_wrapper.js?url";
import dracoWasm from "three/addons/libs/draco/gltf/draco_decoder.wasm?url";
import { placeLight } from "../../scene/build";
import type { Light } from "../../scene/scene";
import type { ModelFacts } from "../../studio";

export interface Part {
  name: string;
  material: string;
  triangles: number;
  size: [number, number, number];
}

interface Loaded {
  root: THREE.Object3D;
  clips: THREE.AnimationClip[];
}

async function load(url: string, ext: string): Promise<Loaded> {
  const plain = (geometry: THREE.BufferGeometry): Loaded => {
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ color: 0xb9bdc4, roughness: 0.65, vertexColors: !!geometry.attributes.color, side: THREE.DoubleSide });
    return { root: new THREE.Mesh(geometry, material), clips: [] };
  };
  const from = <T>(m: Promise<T>) => m;
  switch (ext) {
    case "glb":
    case "gltf": {
      const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
        from(import("three/addons/loaders/GLTFLoader.js")),
        from(import("three/addons/loaders/DRACOLoader.js")),
        from(import("three/addons/libs/meshopt_decoder.module.js")),
      ]);
      const draco = new DRACOLoader();
      draco.setDecoderPath({ js: dracoJs, wasm: dracoWasm } as never);
      try {
        const g = await new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
        return { root: g.scene, clips: g.animations };
      } finally {
        draco.dispose();
      }
    }
    case "fbx": {
      const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
      const g = await new FBXLoader().loadAsync(url);
      return { root: g, clips: g.animations };
    }
    case "obj": {
      const [{ OBJLoader }, { MTLLoader }] = await Promise.all([from(import("three/addons/loaders/OBJLoader.js")), from(import("three/addons/loaders/MTLLoader.js"))]);
      const loader = new OBJLoader();
      const text = await (await fetch(url)).text();
      const lib = /^mtllib\s+(.+?)\s*$/m.exec(text.slice(0, 20_000))?.[1];
      if (lib) {
        const base = url.replace(/[^/]*$/, "");
        const m = await new MTLLoader().setPath(base).loadAsync(encodeURI(lib)).catch(() => null);
        if (m) (m.preload(), loader.setMaterials(m));
      }
      return { root: loader.parse(text), clips: [] };
    }
    case "stl":
      return plain(await new (await import("three/addons/loaders/STLLoader.js")).STLLoader().loadAsync(url));
    case "ply":
      return plain(await new (await import("three/addons/loaders/PLYLoader.js")).PLYLoader().loadAsync(url));
    case "3mf":
      return { root: await new (await import("three/addons/loaders/3MFLoader.js")).ThreeMFLoader().loadAsync(url), clips: [] };
  }
  throw new Error("The Studio can't show this kind of 3D file.");
}

const trianglesOf = (g: THREE.BufferGeometry) => Math.floor((g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3);
const materialsOf = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.material : [m.material]);

function texturesOf(m: THREE.Material): THREE.Texture[] {
  return Object.values(m).filter((v): v is THREE.Texture => !!(v as THREE.Texture)?.isTexture);
}

function factsOf(root: THREE.Object3D, clips: THREE.AnimationClip[], size: THREE.Vector3): ModelFacts {
  const f: ModelFacts = { triangles: 0, vertices: 0, meshes: 0, materials: 0, textures: 0, largest: 0, clips: clips.length, bones: 0, size: [size.x, size.y, size.z], noUv: 0 };
  const materials = new Set<THREE.Material>();
  const textures = new Set<unknown>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) f.bones++;
    const mesh = o as THREE.Mesh;
    // An ink line is the same mesh once more.
    if (!mesh.isMesh || mesh.userData.line) return;
    f.meshes++;
    f.triangles += trianglesOf(mesh.geometry) * ((mesh as THREE.InstancedMesh).count ?? 1);
    f.vertices += mesh.geometry.attributes.position?.count ?? 0;
    for (const m of materialsOf(mesh)) {
      materials.add(m);
      const maps = texturesOf(m);
      if (maps.length && !mesh.geometry.attributes.uv) f.noUv++;
      for (const t of maps) {
        const image = t.image as { width?: number; height?: number } | null;
        textures.add(t.source ?? t);
        f.largest = Math.max(f.largest, image?.width ?? 0, image?.height ?? 0);
      }
    }
  });
  f.materials = materials.size;
  f.textures = textures.size;
  return f;
}

/** A maker that knows how large its model is says so; asking every point of a skinned one takes a while. */
const boxOf = (o: THREE.Object3D) => (o.userData.box as THREE.Box3 | undefined)?.clone() ?? new THREE.Box3().setFromObject(o, true);

export type Look = { wire: boolean; grid: boolean; spin: boolean; light: number };

/** A box around one part that turns with it. three's own BoxHelper stays square to the world, so it grows as the part turns. */
class PartBox extends THREE.Group {
  private lines: THREE.Box3Helper;
  constructor(
    private mesh: THREE.Mesh,
    color: THREE.ColorRepresentation,
  ) {
    super();
    this.matrixAutoUpdate = false;
    this.lines = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(color));
    this.add(this.lines);
    this.update();
  }
  update() {
    const skin = this.mesh as THREE.SkinnedMesh;
    if (skin.isSkinnedMesh) skin.computeBoundingBox();
    else if (!this.mesh.geometry.boundingBox) this.mesh.geometry.computeBoundingBox();
    const box = skin.isSkinnedMesh ? skin.boundingBox : this.mesh.geometry.boundingBox;
    if (box) this.lines.box.copy(box);
    this.mesh.updateWorldMatrix(true, false);
    this.matrix.copy(this.mesh.matrixWorld);
    this.updateMatrixWorld(true);
  }
  dispose() {
    this.lines.dispose();
  }
}

export class Stage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  private controls: OrbitControls;
  private key = new THREE.DirectionalLight(0xffffff, 1.4);
  private grid: THREE.GridHelper | null = null;
  private root: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private action: THREE.AnimationAction | null = null;
  private box: PartBox | null = null;
  private picked: THREE.Mesh | null = null;
  private frame = 0;
  private last = 0;
  private watch: ResizeObserver;
  private radius = 1;
  private env: THREE.Texture;
  private over = false;
  /** A scene file brings its own light; a model on its own gets one that follows the view. */
  private lit: Light | null = null;
  private floor: THREE.Mesh | null = null;
  private mid = new THREE.Vector3();
  clips: THREE.AnimationClip[] = [];
  onTime: (t: number) => void = () => {};

  constructor(
    private host: HTMLElement,
    private look: Look,
    colours: { line: string; accent: string },
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.lines = colours;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.cssText = "display:block;width:100%;height:100%;outline:none";
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.env = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.env;
    this.scene.add(this.key, this.key.target);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener("change", this.draw);
    this.controls.addEventListener("start", this.draw);
    this.watch = new ResizeObserver(this.size);
    this.watch.observe(host);
    this.size();
  }
  private lines: { line: string; accent: string };

  private size = () => {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  };

  /** Ask for a new frame. Keeps going by itself while something moves. */
  draw = () => {
    if (!this.frame && !this.over) this.frame = requestAnimationFrame(this.tick);
  };
  private tick = (now: number) => {
    this.frame = 0;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const playing = !!this.action && !this.action.paused;
    if (playing) {
      this.mixer!.update(dt);
      this.onTime(this.action!.time);
      this.box?.update();
    }
    this.controls.autoRotate = this.look.spin;
    this.controls.autoRotateSpeed = 1.6;
    const moved = this.controls.update(dt);
    // The light follows the view, so no side is ever black.
    if (!this.lit) this.key.position.copy(this.camera.position).add(new THREE.Vector3(this.radius, this.radius * 1.5, 0));
    this.renderer.render(this.scene, this.camera);
    if (playing || moved || this.look.spin) this.draw();
  };

  async open(url: string, ext: string): Promise<ModelFacts | null> {
    const { root, clips } = await load(url, ext);
    if (this.over) return (clear(root), null);
    const facts = this.put(root, clips);
    if (clips.length) this.play(0);
    return facts;
  }

  /** A scene file, drawn again after each change: the view, the move and its time stay. */
  show(root: THREE.Object3D, clips: THREE.AnimationClip[], ground: string | null): ModelFacts {
    const was = this.action && { name: this.action.getClip().name, time: this.action.time, paused: this.action.paused };
    const facts = this.put(root, clips);
    const i = was ? clips.findIndex((c) => c.name === was.name) : -1;
    if (i >= 0) {
      this.play(i);
      this.action!.time = Math.min(was!.time, clips[i].duration);
      this.mixer!.update(0);
      this.action!.paused = was!.paused;
    }
    this.renderer.shadowMap.enabled = true;
    if (this.floor) (this.scene.remove(this.floor), this.floor.geometry.dispose(), (this.floor.material as THREE.Material).dispose());
    const wide = this.radius * 14;
    // With no ground of its own there's still a shadow to stand on.
    const paint = ground ? new THREE.MeshStandardMaterial({ color: ground, roughness: 1 }) : new THREE.ShadowMaterial({ opacity: 0.28 });
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(wide / 2, 96), paint);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.copy(this.grid!.position);
    this.floor.position.y -= this.radius * 2e-3;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
    if (this.lit) this.light(this.lit);
    return facts;
  }

  light(l: Light) {
    this.lit = l;
    placeLight(this.key, l, this.mid, this.radius);
    this.scene.environmentIntensity = l.fill;
    // Drawn characters bring a shader of their own, which takes the light all around as a number.
    this.root?.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) for (const m of materialsOf(mesh)) if ((m as THREE.ShaderMaterial).uniforms?.fill) (m as THREE.ShaderMaterial).uniforms.fill.value = l.fill;
    });
    this.key.castShadow = true;
    const c = this.key.shadow.camera;
    const r = this.radius * 1.6;
    [c.left, c.right, c.top, c.bottom, c.near, c.far] = [-r, r, r, -r, this.radius, this.radius * 9];
    c.updateProjectionMatrix();
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.normalBias = this.radius * 0.012;
    this.key.shadow.radius = 5;
    this.draw();
  }

  /** The first drawn piece of a named part. */
  pickName(name: string) {
    let found: THREE.Mesh | null = null;
    this.root?.getObjectByName(name)?.traverse((o) => (found ??= (o as THREE.Mesh).isMesh ? (o as THREE.Mesh) : null));
    this.pick(found);
  }

  private put(root: THREE.Object3D, clips: THREE.AnimationClip[]): ModelFacts {
    const again = !!this.root;
    this.pick(null);
    if (this.root) (this.scene.remove(this.root), clear(this.root));
    this.root = root;
    this.scene.add(root);
    root.updateMatrixWorld(true);
    this.clips = clips;
    this.mixer = clips.length ? new THREE.AnimationMixer(root) : null;
    this.action = null;
    const box = boxOf(root);
    if (box.isEmpty()) throw new Error("There's nothing to see in this model: it has no shapes.");
    const size = box.getSize(new THREE.Vector3());
    this.radius = Math.max(1e-6, size.length() / 2);
    this.camera.near = this.radius / 200;
    this.camera.far = this.radius * 200;
    this.camera.updateProjectionMatrix();
    if (this.grid) (this.scene.remove(this.grid), this.grid.dispose());
    // Squares of a round size, so the grid says how large the model is.
    const square = 10 ** Math.floor(Math.log10(Math.max(size.x, size.z, this.radius / 4)));
    const count = Math.ceil((Math.max(size.x, size.z) * 1.6) / square / 2) * 2 + 2;
    this.grid = new THREE.GridHelper(square * count, count, this.lines.line, this.lines.line);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.55;
    const mid = box.getCenter(this.mid);
    this.grid.position.set(mid.x, box.min.y, mid.z);
    this.scene.add(this.grid);
    this.set(this.look);
    // A model that was only changed keeps the view you had.
    if (!again) this.fit();
    return factsOf(root, clips, size);
  }

  fit = () => {
    const target = this.picked ?? this.root;
    if (!target) return;
    const sphere = boxOf(target).getBoundingSphere(new THREE.Sphere());
    const half = (this.camera.fov * Math.PI) / 360;
    const far = sphere.radius / Math.sin(Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect)));
    const way = this.camera.position.clone().sub(this.controls.target);
    if (way.lengthSq() < 1e-12 || !this.picked) way.set(0.75, 0.45, 1);
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(way.normalize(), far * 1.05);
    this.controls.update();
    this.draw();
  };

  /** Straight in front of one place, close enough that a ball of this size fills the view. */
  near(at: [number, number, number], size: number) {
    const half = (this.camera.fov * Math.PI) / 360;
    const far = size / Math.sin(Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect)));
    this.controls.target.set(...at);
    this.camera.position.set(at[0] + far * 0.18, at[1] + far * 0.04, at[2] + far);
    this.controls.update();
    this.draw();
  }

  /** Looks straight at one side. */
  face(way: "front" | "side" | "top" | "back") {
    const d = this.camera.position.distanceTo(this.controls.target);
    const v = { front: [0, 0, 1], side: [1, 0, 0], top: [0, 1, 0.0001], back: [0, 0, -1] }[way];
    this.camera.position.copy(this.controls.target).addScaledVector(new THREE.Vector3(v[0], v[1], v[2]), d);
    this.controls.update();
    this.draw();
  }

  set(look: Look) {
    this.look = look;
    this.renderer.toneMappingExposure = look.light;
    if (this.grid) this.grid.visible = look.grid;
    this.root?.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) for (const m of materialsOf(mesh)) if ("wireframe" in m) m.wireframe = look.wire;
    });
    this.draw();
  }

  play(i: number) {
    if (!this.mixer || !this.clips[i]) return;
    this.mixer.stopAllAction();
    this.action = this.mixer.clipAction(this.clips[i]);
    this.action.reset().play();
    this.draw();
  }
  pause(p: boolean) {
    if (this.action) this.action.paused = p;
    this.draw();
  }
  seek(t: number) {
    if (!this.action || !this.mixer) return;
    this.action.time = t;
    this.mixer.update(0);
    this.box?.update();
    this.draw();
  }

  private hit(x: number, y: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.camera);
    return (this.root && ray.intersectObject(this.root, true).find((h) => (h.object as THREE.Mesh).isMesh && shown(h.object))) || null;
  }
  /** The part under a point of the stage, now marked. */
  pickAt(x: number, y: number): Part | null {
    const hit = this.hit(x, y);
    return this.pick(hit ? (hit.object as THREE.Mesh) : null, hit ? hit.face?.materialIndex : 0);
  }
  /** Only what it is, without a mark: what its maker wrote on it, or its name. */
  under(x: number, y: number): { name: string; from?: string } | null {
    const o = this.hit(x, y)?.object;
    return o ? { name: o.name.replace(/ line$/, ""), from: o.userData.from as string | undefined } : null;
  }
  pick(mesh: THREE.Mesh | null, material = 0): Part | null {
    if (this.box) (this.scene.remove(this.box), this.box.dispose(), (this.box = null));
    this.picked = mesh;
    this.draw();
    if (!mesh) return null;
    this.box = new PartBox(mesh, this.lines.accent);
    this.scene.add(this.box);
    const size = new THREE.Box3().setFromObject(mesh, true).getSize(new THREE.Vector3());
    // Exporters often leave the mesh unnamed and name what holds it.
    let named: THREE.Object3D | null = mesh;
    while (named && !named.name && named !== this.root) named = named.parent;
    const mats = materialsOf(mesh);
    return { name: named?.name ?? "", material: (mats[material] ?? mats[0])?.name ?? "", triangles: trianglesOf(mesh.geometry), size: [size.x, size.y, size.z] };
  }
  hidePicked() {
    if (this.picked) this.picked.visible = false;
    this.pick(null);
  }
  showAll() {
    this.root?.traverse((o) => (o.visible = true));
    this.draw();
  }

  /** What's on the stage, as a picture on a plain ground, or on none. */
  async picture(ground: string | null): Promise<Blob> {
    const box = this.box?.visible;
    this.scene.background = ground ? new THREE.Color(ground) : null;
    this.renderer.render(this.scene, this.camera);
    const blob = await new Promise<Blob | null>((ok) => this.renderer.domElement.toBlob(ok, "image/png"));
    this.scene.background = null;
    if (box) this.box!.visible = true;
    this.draw();
    if (!blob) throw new Error("Couldn't make the picture.");
    return blob;
  }

  dispose() {
    this.over = true;
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
    this.controls.dispose();
    this.pick(null);
    if (this.root) clear(this.root);
    this.grid?.dispose();
    this.floor?.geometry.dispose();
    this.env.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));

function clear(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of materialsOf(mesh)) {
      for (const t of texturesOf(m)) t.dispose();
      m.dispose();
    }
  });
}
