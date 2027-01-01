// Hats for the ball. Sizes are in ball radii; y = 0 is where the hat sits.
window.Golf = window.Golf || {};

Golf.HATS = [
  ['none', 'No hat'], ['party', 'Party hat'], ['top', 'Top hat'], ['propeller', 'Propeller cap'],
  ['crown', 'Crown'], ['wizard', 'Wizard hat'], ['mushroom', 'Mushroom'], ['traffic', 'Traffic cone'],
];

Golf.buildHat = function (THREE, id) {
  const hat = new THREE.Group();
  const part = (geometry, color, y = 0, x = 0, z = 0, parent = hat) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.7, side: THREE.DoubleSide }));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const tube = (top, bottom, height, sides = 24, open = false) => new THREE.CylinderGeometry(top, bottom, height, sides, 1, open);
  const dome = (r) => new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);

  if (id === 'party') {
    part(tube(0.02, 0.62, 1.5), 0x4fb3bf, 0.7);
    part(tube(0.24, 0.37, 0.3), 0xffd27a, 0.72);
    part(new THREE.SphereGeometry(0.18, 14, 10), 0xff7a66, 1.5);
  }
  if (id === 'top') {
    part(tube(1.05, 1.05, 0.08), 0x2d2a3e);
    part(tube(0.68, 0.6, 1.1), 0x2d2a3e, 0.55);
    part(tube(0.63, 0.62, 0.2), 0xd94f5c, 0.16);
  }
  if (id === 'propeller') {
    for (let i = 0; i < 6; i++) {
      part(new THREE.SphereGeometry(0.72, 6, 12, i * Math.PI / 3, Math.PI / 3, 0, Math.PI / 2), [0xff6b57, 0xffd24d, 0x4aa3df][i % 3]);
    }
    part(tube(0.05, 0.05, 0.3, 8), 0x444455, 0.82);
    hat.userData.spinner = new THREE.Group();
    hat.userData.spinner.position.y = 0.98;
    hat.add(hat.userData.spinner);
    part(new THREE.BoxGeometry(1.5, 0.05, 0.2), 0x59c08a, 0, 0, 0, hat.userData.spinner);
  }
  if (id === 'crown') {
    part(tube(0.72, 0.62, 0.45, 24, true), 0xffc93c, 0.2);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3, x = Math.cos(a) * 0.68, z = Math.sin(a) * 0.68;
      part(new THREE.ConeGeometry(0.18, 0.45, 4), 0xffc93c, 0.6, x, z);
      part(new THREE.SphereGeometry(0.08, 10, 8), 0xe0486a, 0.86, x, z);
    }
  }
  if (id === 'wizard') {
    part(tube(1.15, 1.15, 0.07), 0x4b3a8f);
    part(tube(0.34, 0.64, 0.85), 0x4b3a8f, 0.42);
    part(tube(0.02, 0.34, 0.8), 0x4b3a8f, 1.16, 0, 0.13).rotation.x = 0.35;
    part(tube(0.6, 0.65, 0.18), 0xffd27a, 0.13);
    part(new THREE.OctahedronGeometry(0.14), 0xffe9a8, 0.55, 0, -0.52);
  }
  if (id === 'mushroom') {
    part(tube(0.34, 0.4, 0.5), 0xfff0d8, 0.15);
    part(dome(0.95), 0xe2574c, 0.35).scale.y = 0.75;
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 0.4;
      part(new THREE.SphereGeometry(0.15, 10, 8), 0xfff6e6, 0.72, Math.cos(a) * 0.68, Math.sin(a) * 0.68);
    }
    part(new THREE.SphereGeometry(0.17, 10, 8), 0xfff6e6, 1.02);
  }
  if (id === 'traffic') {
    part(new THREE.BoxGeometry(1.3, 0.1, 1.3), 0xff7b2e);
    part(tube(0.12, 0.5, 1.3), 0xff7b2e, 0.68);
    part(tube(0.27, 0.37, 0.3), 0xffffff, 0.72);
  }
  return hat;
};
