// Every object that can stand on a course. To add one, write a function that draws it
// and give it an entry in Golf.OBJECTS at the bottom. The game and the level editor
// find it there by themselves.
//
// A look function builds the object out of parts:
//   part(shape, color, y, x, z)   adds one part. y is its height above the ground,
//                                 x and z move it sideways. Leave out what is 0.
//   glow(shape, color, y, x, z)   the same, but it shines and casts no shadow
//   radius, height                the size of the solid part, if the object has one
//   below                         how far the object's foot reaches under the ground.
//                                 More than 0 only when it stands beside the course
// Sizes are in metres. The ball is 0.24 across and a wall is 0.35 high.
window.Golf = window.Golf || {};

(() => {
  function drawPost({ THREE, part, radius, height }) {
    part(new THREE.CylinderGeometry(radius, radius, height, 28), 0x38537a, height / 2);
    part(new THREE.CylinderGeometry(radius * 0.7, radius, 0.12, 28), 0xffe2c4, height + 0.06);
  }

  function drawLantern({ THREE, part, glow, below }) {
    const top = 1.7;
    part(new THREE.CylinderGeometry(0.04, 0.06, top + below, 8), 0x3b3350, (top - below) / 2);
    glow(new THREE.OctahedronGeometry(0.2), 0xffd27a, 1.85);
    part(new THREE.ConeGeometry(0.26, 0.18, 4), 0x3b3350, 2.12);
  }

  // look:  the function that draws it
  // solid: the round part the ball bounces off. Leave it out if it is only decoration
  // sizes: the smallest and largest radius the editor allows. Leave it out for one size
  // name:  its button in the level editor. color: its dot on the plan, if you want another one
  Golf.OBJECTS = {
    post: {
      name: 'Post', color: '#38537a',
      look: drawPost,
      solid: { radius: 0.3, height: 0.6 },
      sizes: [0.1, 1.5],
    },
    lantern: {
      name: 'Lantern', color: '#ffd27a',
      look: drawLantern,
    },
  };

  // The solid part of an object on a course, or null if the ball passes through it.
  Golf.solidOf = function ({ kind, radius }) {
    const entry = Golf.OBJECTS[kind];
    if (!entry) throw new Error(`There is no object called "${kind}" in objects.js`);
    return entry.solid ? { radius: radius ?? entry.solid.radius, height: entry.solid.height } : null;
  };
})();
