// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Pipeline scene — the one memorable moment: capital particles flow through
 * the deterministic stages, ND stages emit drafts that sink into the T1 lane,
 * and EVERYTHING queues at the amber human ring (S7). On each approval pulse
 * the ring flashes and one batch crosses. Nothing passes otherwise.
 */
import * as THREE from "three";

const COLOR = {
  d: new THREE.Color("#67d4e8"),
  nd: new THREE.Color("#e878c0"),
  human: new THREE.Color("#ecc470"),
  faint: new THREE.Color("#2a3040"),
};

export const STAGES = [
  { id: "S0", name: "Universe", kind: "d", tier: "T0", desc: "who is investable at all — versioned rules, quarterly review" },
  { id: "S1", name: "Ingest", kind: "d", tier: "T0", desc: "coverage-monotone imports; stale data degrades to no-new-decisions" },
  { id: "S2.5", name: "Research", kind: "nd", tier: "T1", desc: "ND sourcing — proposes candidates, cannot skip the screen" },
  { id: "S3", name: "Screen", kind: "d", tier: "T0", desc: "mom 12-1 ∩ 6-1, Amihud, E/P·ROE·P/B, absolute vetoes — no composite" },
  { id: "S3.5", name: "Expectation", kind: "d", tier: "T0", desc: "reverse-DCF: what the current price already implies" },
  { id: "S4", name: "Debate", kind: "nd", tier: "T1", desc: "Bull/Bear personas file in isolation; Orchestrator synthesizes" },
  { id: "S5", name: "Plan", kind: "d", tier: "T1", desc: "PolicyGate: band order, stop monotonicity, concentration caps" },
  { id: "S7", name: "Approval", kind: "human", tier: "T3", desc: "THE gate — human owner only; two-key for size; exits never delayed" },
  { id: "S8", name: "Execute", kind: "d", tier: "T2", desc: "audited fills, chain-linked accounting, append-only ledger" },
];

const GATE_INDEX = STAGES.findIndex((s) => s.kind === "human");
const PARTICLES = 260;
const APPROVAL_PERIOD = 4.2; // seconds between approval pulses

export function mountPipeline(canvas) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0c0e14, 14, 30);
  const camera = new THREE.PerspectiveCamera(38, 2, 0.1, 60);
  camera.position.set(0, 2.2, 11.5);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.AmbientLight(0x8899bb, 0.5));
  const keyLight = new THREE.DirectionalLight(0xffffff, 0.9);
  keyLight.position.set(4, 6, 8);
  scene.add(keyLight);

  const SPAN = 12;
  const xAt = (i) => -SPAN / 2 + (SPAN * i) / (STAGES.length - 1);

  // Tier lanes — faint horizontal rules situating the permission model.
  const laneMat = new THREE.LineBasicMaterial({ color: COLOR.faint, transparent: true, opacity: 0.6 });
  for (const y of [-1.6, 0]) {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-SPAN / 2 - 1, y, 0),
      new THREE.Vector3(SPAN / 2 + 1, y, 0),
    ]);
    scene.add(new THREE.Line(geo, laneMat));
  }

  // Stage nodes: D = box, ND = octahedron (drafts sink to the T1 lane), HUMAN = torus ring.
  const nodes = [];
  let gateRing = null;
  STAGES.forEach((stage, i) => {
    const color = COLOR[stage.kind];
    let mesh;
    if (stage.kind === "human") {
      mesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.07, 16, 64),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55, roughness: 0.3 }),
      );
      gateRing = mesh;
    } else if (stage.kind === "nd") {
      mesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.42),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.4, transparent: true, opacity: 0.92 }),
      );
      mesh.position.y = -0.55; // ND sits below the money lane — it drafts, it does not execute
    } else {
      mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.55, 0.55),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.22, roughness: 0.5 }),
      );
    }
    mesh.position.x = xAt(i);
    if (stage.kind !== "nd") mesh.position.y = 0;
    scene.add(mesh);

    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 0.78, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, side: THREE.DoubleSide }),
    );
    halo.position.copy(mesh.position);
    scene.add(halo);
    nodes.push({ mesh, halo, stage });
  });

  // Money-lane particles: t in [0,1] along the lane; they hold at the gate until a pulse.
  const gateT = GATE_INDEX / (STAGES.length - 1);
  const particleGeo = new THREE.BufferGeometry();
  const positions = new Float32Array(PARTICLES * 3);
  const state = Array.from({ length: PARTICLES }, (_, i) => ({
    t: (i / PARTICLES) * gateT, // start distributed before the gate
    speed: 0.018 + (i % 7) * 0.0035,
    released: false,
  }));
  particleGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const particles = new THREE.Points(
    particleGeo,
    new THREE.PointsMaterial({ color: COLOR.d, size: 0.06, transparent: true, opacity: 0.9 }),
  );
  scene.add(particles);

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w * renderer.getPixelRatio() || canvas.height !== h * renderer.getPixelRatio()) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Narrow viewports: pull the camera back so all nine stages stay in frame,
      // and push the fog out with it so distance never swallows the nodes.
      camera.position.z = 11.5 * Math.max(1, 1.85 / camera.aspect);
      scene.fog.near = camera.position.z + 2.5;
      scene.fog.far = camera.position.z + 19;
      camera.updateProjectionMatrix();
    }
  }

  let mouseX = 0;
  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    mouseX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  });

  const clock = new THREE.Clock();
  let lastPulse = 0;
  let flash = 0;

  function frame() {
    resize();
    const t = clock.getElapsedTime();

    // Approval pulse: the ONLY release mechanism.
    if (t - lastPulse > APPROVAL_PERIOD) {
      lastPulse = t;
      flash = 1;
      let released = 0;
      for (const p of state) {
        if (!p.released && p.t >= gateT - 0.015 && released < 40) {
          p.released = true;
          released += 1;
        }
      }
    }
    flash = Math.max(0, flash - clock.getDelta() * 2.2);

    for (let i = 0; i < PARTICLES; i++) {
      const p = state[i];
      p.t += p.speed * (reduced ? 0 : 0.016);
      if (!p.released && p.t > gateT) p.t = gateT - 0.001 - (i % 30) * 0.0012; // queue before the ring
      if (p.t > 1) {
        p.t = 0;
        p.released = false;
      }
      const x = -SPAN / 2 + p.t * SPAN;
      const wobble = Math.sin(t * 1.4 + i) * 0.06;
      positions[i * 3] = x;
      positions[i * 3 + 1] = wobble;
      positions[i * 3 + 2] = Math.cos(i) * 0.12;
    }
    particleGeo.attributes.position.needsUpdate = true;

    if (gateRing) {
      gateRing.rotation.y = t * 0.6;
      gateRing.material.emissiveIntensity = 0.55 + flash * 1.6;
      gateRing.scale.setScalar(1 + flash * 0.12);
    }
    for (const { mesh, stage } of nodes) {
      if (stage.kind === "nd") mesh.rotation.y = t * 0.8;
      if (stage.kind === "d") mesh.rotation.y = t * 0.25;
    }

    camera.position.x += (mouseX * 0.9 - camera.position.x) * 0.04;
    camera.lookAt(0, -0.1, 0);
    renderer.render(scene, camera);
    if (!reduced) requestAnimationFrame(frame);
  }

  frame();
  if (reduced) renderer.render(scene, camera);
}
