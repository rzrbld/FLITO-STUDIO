import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";

export interface ViewerOptions {
  wireframe: boolean;
  grid: boolean;
  autoSpin: boolean;
}

export interface ViewerHandle {
  loadSplats: (url: string) => void;
  loadMesh: (url: string) => void;
  clear: () => void;
  resetView: () => void;
  setOptions: (options: Partial<ViewerOptions>) => void;
  setOrientation: (quaternion: number[], scale: number[]) => void;
  screenshot: () => string | null;
  dispose: () => void;
}

function makeShadowTexture(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(0,0,0,0.55)");
  gradient.addColorStop(0.55, "rgba(0,0,0,0.22)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createViewer(container: HTMLElement): ViewerHandle {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 200);
  camera.position.set(1.9, 1.15, 2.3);

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: true,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";

  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.9;
  controls.zoomSpeed = 0.9;
  controls.target.set(0, 0.05, 0);
  controls.minDistance = 0.15;
  controls.maxDistance = 60;

  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x14141c, 0.85);
  scene.add(hemisphere);
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(2.4, 4.2, 3.0);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x8b5cf6, 1.1);
  rim.position.set(-3.0, 2.0, -2.6);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0x22d3ee, 0.35);
  fill.position.set(-1.5, -1.0, 2.5);
  scene.add(fill);

  const spark = new SparkRenderer({ renderer });
  scene.add(spark);

  const stage = new THREE.Group();
  scene.add(stage);

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: makeShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.75;
  stage.add(shadow);

  const grid = new THREE.GridHelper(2, 16, 0x3f3f4d, 0x1b1b24);
  const gridMaterial = grid.material as THREE.Material;
  gridMaterial.transparent = true;
  gridMaterial.opacity = 0.55;
  grid.position.y = -0.76;
  stage.add(grid);

  const axes = new THREE.AxesHelper(0.35);
  axes.position.y = -0.759;
  stage.add(axes);

  const options: ViewerOptions = { wireframe: false, grid: true, autoSpin: false };

  // FLiTo/LiTo writes Gaussians and meshes in a Z-up frame (Open3D convention). The scene is
  // three.js Y-up, so the base group turns Z up -> Y up (the same -90° X the upstream demo
  // applies). The outer group carries the user's rotate/flip transforms.
  const orientation = new THREE.Group();
  scene.add(orientation);
  const model = new THREE.Group();
  model.rotation.x = -Math.PI / 2;
  orientation.add(model);

  let splat: SplatMesh | null = null;
  let meshRoot: THREE.Object3D | null = null;
  let meshMaterials: THREE.MeshStandardMaterial[] = [];
  let homes: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
  let loadToken = 0;

  function currentWorldBox(): THREE.Box3 | null {
    scene.updateMatrixWorld(true);
    if (splat) return splat.getBoundingBox().clone().applyMatrix4(splat.matrixWorld);
    if (meshRoot) return new THREE.Box3().setFromObject(meshRoot);
    return null;
  }

  function frameLoaded() {
    const box = currentWorldBox();
    if (box) frame(box);
  }

  function applyGridVisibility() {
    stage.visible = options.grid;
  }

  function frame(box: THREE.Box3) {
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.12);
    const distance = radius * 2.35;
    const center = sphere.center;
    camera.position.set(center.x + distance * 0.72, center.y + distance * 0.42, center.z + distance * 0.72);
    controls.target.copy(center);
    camera.near = Math.max(0.005, radius / 200);
    camera.far = Math.max(60, distance * 40);
    camera.updateProjectionMatrix();
    controls.update();
    homes = { position: camera.position.clone(), target: controls.target.clone() };

    stage.position.set(center.x, 0, center.z);
    const floorY = box.min.y - radius * 0.015;
    grid.position.y = floorY - center.y + 0.0001;
    axes.position.y = floorY - center.y + 0.002;
    shadow.position.y = floorY - center.y - 0.001;
    const span = Math.max(radius * 2.1, 0.4);
    shadow.scale.set(span, span, 1);
    const gridSize = Math.max(2, radius * 5.2);
    grid.scale.set(gridSize / 2, 1, gridSize / 2);
  }

  function clearSplats() {
    if (splat) {
      model.remove(splat);
      splat.dispose();
      splat = null;
    }
  }

  function clearMesh() {
    if (meshRoot) {
      model.remove(meshRoot);
      meshRoot.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          materials.forEach((material) => material?.dispose());
        }
      });
      meshRoot = null;
      meshMaterials = [];
    }
  }

  function applyWireframe() {
    meshMaterials.forEach((material) => {
      material.wireframe = options.wireframe;
    });
  }

  function resetView() {
    if (homes) {
      camera.position.copy(homes.position);
      controls.target.copy(homes.target);
      controls.update();
    }
  }

  function loadSplats(url: string) {
    const token = ++loadToken;
    clearMesh();
    clearSplats();
    let next: SplatMesh;
    try {
      next = new SplatMesh({
        url,
        onLoad: () => {
          if (token !== loadToken) return;
          frameLoaded();
        },
      });
    } catch (error) {
      console.error("[viewer] splat init failed", error);
      return;
    }
    next.initialized.catch((error) => console.error("[viewer] splat initialization failed", error));
    splat = next;
    model.add(next);
  }

  function loadMesh(url: string) {
    const token = ++loadToken;
    clearSplats();
    clearMesh();
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        if (token !== loadToken) return;
        const root = gltf.scene;
        const materials: THREE.MeshStandardMaterial[] = [];
        root.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          const geometry = mesh.geometry;
          const hasColors = Boolean(geometry.getAttribute("color"));
          const material = new THREE.MeshStandardMaterial({
            vertexColors: hasColors,
            roughness: 0.52,
            metalness: 0.03,
            envMapIntensity: 1.0,
            side: THREE.DoubleSide,
            flatShading: false,
          });
          materials.push(material);
          mesh.material = material;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
        });
        meshMaterials = materials;
        meshRoot = root;
        model.add(root);
        applyWireframe();
        frameLoaded();
      },
      undefined,
      (error) => {
        console.error("mesh load failed", error);
      },
    );
  }

  function clear() {
    loadToken += 1;
    clearSplats();
    clearMesh();
  }

  function setOptions(next: Partial<ViewerOptions>) {
    Object.assign(options, next);
    applyGridVisibility();
    applyWireframe();
  }

  function setOrientation(quaternion: number[], scale: number[]) {
    orientation.quaternion.set(quaternion[0], quaternion[1], quaternion[2], quaternion[3]);
    orientation.scale.set(scale[0], scale[1], scale[2]);
    frameLoaded();
  }

  function screenshot(): string | null {
    renderer.render(scene, camera);
    try {
      return renderer.domElement.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  function resize() {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  renderer.setAnimationLoop(() => {
    controls.autoRotate = options.autoSpin;
    controls.autoRotateSpeed = 1.6;
    controls.update();
    renderer.render(scene, camera);
  });

  applyGridVisibility();

  return {
    loadSplats,
    loadMesh,
    clear,
    resetView,
    setOptions,
    setOrientation,
    screenshot,
    dispose() {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      clear();
      controls.dispose();
      spark.dispose();
      environment.dispose();
      pmrem.dispose();
      shadow.geometry.dispose();
      (shadow.material as THREE.Material).dispose();
      grid.geometry.dispose();
      gridMaterial.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

