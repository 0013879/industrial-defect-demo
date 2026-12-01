'use strict';

(() => {
  const entry = document.getElementById('workshop');
  const canvasHost = document.getElementById('workshop-canvas');
  const stations = document.getElementById('workshop-stations');
  const enter = document.getElementById('workshop-enter');
  const label = document.getElementById('station-space-label');
  const links = [...stations.querySelectorAll('[data-station]')];
  const pointerHover = matchMedia('(hover:hover) and (pointer:fine)');
  let view, loading, outgoing, hovered, focused;
  let inStations = ['#stations', '#workshop'].includes(location.hash);
  let pointerX = 0;
  let pointerY = 0;
  let dismissLabel;

  function motionEnabled() { return window.InspectionMotion.enabled(); }

  function selectStation(id) {
    clearTimeout(dismissLabel);
    hovered = id;
    const active = focused ?? hovered;
    for (const link of links) link.classList.toggle('is-device-active', link.dataset.station === active);
    if (!active) label.hidden = true;
    view?.invalidate();
  }

  function turnTitle() {
    const enabled = motionEnabled() && !inStations;
    entry.style.setProperty('--title-rx', (enabled ? -pointerY * 7 : 0) + 'deg');
    entry.style.setProperty('--title-ry', (enabled ? pointerX * 11 : 0) + 'deg');
    entry.style.setProperty('--title-light', (enabled ? 50 + pointerX * 38 : 50) + '%');
  }

  function syncMotion() {
    if (!motionEnabled() && outgoing) finishTravel();
    turnTitle();
    view?.update();
  }

  function syncRoute() {
    outgoing = null;
    focused = null;
    selectStation(null);
    entry.classList.remove('is-travelling', 'has-device-hover');
    entry.classList.toggle('is-stations', inStations);
    stations.hidden = !inStations;
    enter.hidden = inStations;
    for (const link of links) link.classList.remove('is-target');
    pointerX = pointerY = 0;
    turnTitle();
    if (!entry.hidden && !loading && !view) {
      loading = import('/static/vendor/three/three.module.min.js')
        .then(createScene)
        .then(scene => { view = scene; view.update(); })
        .catch(() => { entry.classList.add('workshop-static'); });
    }
    view?.update();
  }

  function finishTravel() {
    if (!outgoing) return;
    const destination = outgoing.id;
    outgoing = null;
    location.hash = destination;
    requestAnimationFrame(() => {
      const heading = document.querySelector('#page-' + destination + ' h1');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({preventScroll:true});
      }
    });
  }

  function travel(id) {
    if (outgoing) return;
    outgoing = {id, start: performance.now()};
    if (!view || !motionEnabled()) { finishTravel(); return; }
    label.hidden = true;
    entry.classList.add('is-travelling');
    links.find(link => link.dataset.station === id)?.classList.add('is-target');
    view.update();
  }

  entry.addEventListener('workshop-route', event => {
    inStations = event.detail.stations;
    syncRoute();
  });
  enter.addEventListener('click', () => {
    location.hash = 'stations';
    requestAnimationFrame(() => stations.querySelector('h2').focus({preventScroll:true}));
  });
  document.addEventListener('inspection-motion-change', syncMotion);
  document.addEventListener('visibilitychange', () => view?.update());
  entry.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || !pointerHover.matches) return;
    const bounds = entry.getBoundingClientRect();
    if (motionEnabled()) {
      pointerX = ((event.clientX - bounds.left) / bounds.width - .5) * 2;
      pointerY = ((event.clientY - bounds.top) / bounds.height - .5) * 2;
      turnTitle();
    }
    const station = event.target.closest('[data-station]');
    const id = station?.dataset.station ?? view?.point(event.clientX, event.clientY) ?? null;
    clearTimeout(dismissLabel);
    if (id && id !== hovered) selectStation(id);
    else if (!id && hovered) dismissLabel = setTimeout(() => selectStation(null), 400);
    if (station && station !== label && motionEnabled()) {
      const box = station.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
      const y = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height));
      station.style.setProperty('--pointer-x', (x * 100) + '%');
      station.style.setProperty('--pointer-y', (y * 100) + '%');
      station.style.setProperty('--tilt-x', ((.5 - y) * 4) + 'deg');
      station.style.setProperty('--tilt-y', ((x - .5) * 4) + 'deg');
    }
  });
  entry.addEventListener('pointerleave', () => {
    pointerX = pointerY = 0;
    turnTitle();
    selectStation(null);
  });
  entry.addEventListener('click', event => {
    const link = event.target.closest('[data-station]');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    travel(link.dataset.station);
  });
  for (const link of links) {
    link.addEventListener('pointerleave', () => {
      for (const property of ['--pointer-x', '--pointer-y', '--tilt-x', '--tilt-y']) link.style.removeProperty(property);
    });
    link.addEventListener('focus', () => { focused = link.dataset.station; selectStation(hovered); });
    link.addEventListener('blur', () => { focused = null; selectStation(hovered); });
  }

  function createScene(T) {
    const renderer = new T.WebGLRenderer({antialias:true, alpha:false});
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setClearColor(0x0b1720);
    canvasHost.append(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost', () => {
      view = null;
      entry.classList.add('workshop-static');
      if (outgoing) finishTravel();
    });
    const scene = new T.Scene();
    scene.fog = new T.FogExp2(0x0b1720, .025);
    const camera = new T.PerspectiveCamera(39,1,.1,100);
    const ambient = new T.HemisphereLight(0xd1efff,0x263744,1.1);
    const key = new T.DirectionalLight(0xffedda,2.55);
    key.position.set(-8,13,7);
    const rim = new T.DirectionalLight(0x59d5eb,2.55);
    rim.position.set(8,6,-12);
    const scannerLight = new T.PointLight(0x60daf5, 16, 5, 2);
    scannerLight.position.set(.4, 1.8, .55);
    scene.add(ambient,key,rim,scannerLight);

    const material = (color, metalness=.28, roughness=.6) =>
      new T.MeshStandardMaterial({color,metalness,roughness});
    function surfaceTexture(brushed) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 128;
      const paint = tile.getContext('2d');
      const pixels = paint.createImageData(128,128);
      for (let y = 0; y < 128; y++) {
        for (let x = 0; x < 128; x++) {
          const i = (y * 128 + x) * 4;
          const grain = ((Math.imul(y + 3, 4597) ^ Math.imul(x + 9, 1297)) >>> 3) % 29;
          const seam = !brushed && (x < 2 || y < 2);
          const value = seam ? 68 : (brushed ? 203 + (y % 3) * 6 : 152) + grain;
          pixels.data.set([value,value,value,255],i);
        }
      }
      paint.putImageData(pixels,0,0);
      const texture = new T.CanvasTexture(tile);
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.colorSpace = T.SRGBColorSpace;
      return texture;
    }

    const brush = surfaceTexture(true);
    const tile = surfaceTexture(false);
    tile.repeat.set(47,47);
    const iron = material(0x395461,.36,.48), edge = material(0xa6b9c2,.54,.31);
    const black = material(0x142330), enamel = material(0x2d6874);
    const orange = material(0xb97532), floor = material(0x293e4d,.15,.82);
    iron.map = edge.map = enamel.map = brush;
    floor.map = tile;
    const structure = material(0x243744,.19,.78);
    const screen = new T.MeshBasicMaterial({color:0x59ded4});
    const scan = new T.MeshBasicMaterial({color:0x70ffe4,transparent:true,opacity:.26,depthWrite:false,side:T.DoubleSide});
    const targets = new Map(), pickables = [];
    const ray = new T.Raycaster(), mouse = new T.Vector2();

    function box(group, x,y,z, width,height,depth, mat, bevel = 0) {
      let geometry;
      if (bevel) {
        const w = width / 2 - bevel, h = height / 2 - bevel;
        const profile = new T.Shape();
        profile.moveTo(-w,-h);
        profile.lineTo(w,-h);
        profile.lineTo(w,h);
        profile.lineTo(-w,h);
        profile.closePath();
        geometry = new T.ExtrudeGeometry(profile, {
          depth: depth - bevel * 2, bevelEnabled: true, bevelSegments: 1,
          bevelSize: bevel, bevelThickness: bevel, steps: 1
        });
        geometry.translate(0,0,-depth / 2 + bevel);
      } else geometry = new T.BoxGeometry(width,height,depth);
      const mesh = new T.Mesh(geometry,mat);
      mesh.position.set(x,y,z);
      group.add(mesh);
      return mesh;
    }

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 64;
    const context = shadowCanvas.getContext('2d');
    const gradient = context.createRadialGradient(32,32,4,32,32,32);
    gradient.addColorStop(0,'#02070cd9');
    gradient.addColorStop(1,'#02070c00');
    context.fillStyle = gradient;
    context.fillRect(0,0,64,64);
    const contactMaterial = new T.MeshBasicMaterial({
      map: new T.CanvasTexture(shadowCanvas), transparent:true, depthWrite:false
    });

    function device(id,x,z) {
      const group = new T.Group();
      group.position.set(x,0,z);
      scene.add(group);
      const contact = new T.Mesh(new T.PlaneGeometry(id === 'detection' ? 10 : 3.3, 3),contactMaterial);
      contact.rotation.x = -Math.PI / 2;
      contact.position.y = .008;
      group.add(contact);
      const indicator = new T.MeshBasicMaterial({color:0x457480});
      box(group,0,.07,0,2.45,.14,1.65,black);
      box(group,0,.15,.83,2.3,.035,.04,indicator);
      targets.set(id,{group,indicator});
      return group;
    }

    box(scene,0,-.16,0,95,.24,95,floor);

    for (const x of [-16,-8,0,8,16]) {
      box(scene,x,3.1,-7.5,.24,6.2,.24,structure);
      box(scene,x,5.85,-4.5,.17,.1,5.8,structure);
    }
    box(scene,0,5.95,-7.5,35,.3,.26,structure);
    for (let x=-10;x<=10;x+=2.5) {
      box(scene,x,.03,3.5,1.5,.02,.045,orange);
    }

    const line = device('detection',.3,0);
    box(line,0,.57,0,8.5,.29,1.85,iron,.025);
    for (const x of [-3.7,-1.5,1.5,3.7]) {
      for (const z of [-.76,.76]) box(line,x,.3,z,.17,.58,.17,iron);
    }
    const rollers = [];
    for (let x=-4;x<=4;x+=.32) {
      const roller = new T.Mesh(new T.CylinderGeometry(.103,.103,1.53,12),edge);
      roller.position.set(x,.78,0);
      roller.rotation.x=Math.PI/2;
      box(roller,.104,0,0,.008,1.45,.012,iron);
      rollers.push(roller);
      line.add(roller);
    }
    for (const z of [-.92,.92]) box(line,0,.84,z,8.55,.17,.12,enamel,.015);
    for (const z of [-1.05,1.05]) {
      box(line,0,1.72,z,.52,2.55,.48,enamel,.03);
      box(line,0,.44,z,.67,.18,.51,black);
    }
    box(line,0,3.03,0,.92,.48,2.68,iron,.045);
    box(line,0,2.66,0,.66,.31,1.55,edge,.02);
    box(line,0,2.49,0,.14,.04,1.41,screen);
    const beam=box(line,0,1.71,0,.035,1.57,1.41,scan);
    const sheet=box(line,-1,.92,0,2.05,.062,1.22,edge);
    box(line,0,3.10,1.12,.26,.1,.15,orange);

    const console = device('overview',-4.5,-2.4);
    box(console,0,.56,0,1.6,.8,.67,iron);
    const commandDesk=box(console,0,1.09,0,1.8,.19,.96,edge,.025);
    commandDesk.rotation.x=-.16;
    for(let x=-.59;x<.7;x+=.23) box(console,x,1.2,.09,.105,.035,.1,screen);

    const monitor=device('analysis',4.35,-2.55);
    box(monitor,0,.86,0,.31,1.6,.31,iron);
    box(monitor,0,1.86,0,2.02,1.24,.23,iron,.025);
    box(monitor,0,1.86,.13,1.77,.99,.025,black);
    const monitorSignal = new T.MeshBasicMaterial({color:0x79d9dc});
    box(monitor,.7,2.29,.164,.07,.035,.025,monitorSignal);
    for(let i=0;i<5;i++) {
      const height=[.24,.43,.34,.61,.52][i];
      box(monitor,-.62+i*.31,1.49+height/2,.15,.14,height,.023,screen);
    }

    const archive=device('history',4.7,2.6);
    box(archive,0,.91,0,1.52,1.55,.73,iron,.025);
    for(let i=0;i<4;i++) {
      const y=.38+i*.34;
      box(archive,0,y,.39,1.31,.28,.055,enamel);
      box(archive,0,y+.04,.45,.29,.04,.055,edge);
    }

    const terminal=device('guide',-4.25,2.65);
    box(terminal,0,.73,0,.68,1.21,.6,iron);
    box(terminal,0,1.52,0,1.05,.68,.24,enamel,.02);
    box(terminal,0,1.53,.14,.88,.49,.035,black);
    for(let i=0;i<3;i++) box(terminal,-.09,1.67-i*.13,.165,.54-i*.1,.026,.02,screen);

    for (const [id,{group}] of targets) {
      for (const model of group.children) {
        if (model.material === contactMaterial) continue;
        model.userData.station = id;
        pickables.push(model);
      }
    }

    const look = new T.Vector3();
    const desiredLook = new T.Vector3();
    const desiredPosition = new T.Vector3();
    const projected = new T.Vector3();
    const stationAnchors = {
      overview: [-.35,1.42,0], detection:[0,3.15,.9],
      analysis:[.2,2.35,0], history:[.35,1.5,.45], guide:[-.3,1.5,.25],
    };

    function projectLabel(id) {
      if (!id || !inStations || outgoing) { label.hidden = true; return; }
      camera.updateMatrixWorld();
      projected.set(...stationAnchors[id]).add(targets.get(id).group.position).project(camera);
      if (label.dataset.station !== id) {
        const destination = links.find(link => link.dataset.station === id);
        label.dataset.station = id;
        label.href = destination.getAttribute('href');
        label.querySelector('span').textContent = destination.querySelector('strong').textContent;
      }
      label.style.left = Math.max(10, Math.min(90, (projected.x + 1) * 50)) + '%';
      label.style.top = Math.max(14, Math.min(65, (1 - projected.y) * 50)) + '%';
      label.hidden = false;
    }
    camera.position.set(10,7,12);
    let frame = 0;
    let last = 0;
    let inView = true;

    function resize() {
      const w = canvasHost.clientWidth, h = canvasHost.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w,h,false);
      camera.aspect=w/h;
      camera.updateProjectionMatrix();
    }

    function point(x,y) {
      const r=canvasHost.getBoundingClientRect();
      if (!inStations || !r.width || !r.height) return null;
      mouse.set((x-r.left)/r.width*2-1,1-(y-r.top)/r.height*2);
      ray.setFromCamera(mouse,camera);
      return ray.intersectObjects(pickables,false)[0]?.object.userData.station ?? null;
    }

    function render(now) {
      frame = 0;
      if (entry.hidden || document.hidden || !inView || entry.classList.contains('workshop-static')) return;
      const animate = motionEnabled();
      const portrait = camera.aspect < 1;
      const offset = animate ? pointerX : 0;
      const elevation = animate ? pointerY : 0;
      if (outgoing) {
        const position = targets.get(outgoing.id).group.position;
        const progress = Math.min(1,(now-outgoing.start)/420);
        desiredLook.set(position.x,.8,position.z);
        desiredPosition.set(position.x+2.7,2.3,position.z+3.3);
        if (progress === 1) { finishTravel(); return; }
      } else {
        desiredLook.set(inStations ? 0 : -1.4, .86, 0);
        desiredPosition.set((inStations ? 7 : 9) + offset*.63,
          (inStations ? 6.65 : 6.3) + elevation*.42,
          (portrait ? 20 : inStations ? 11.8 : 12.8) - offset*.42);
      }
      const blend=animate ? 1-Math.exp(-Math.min(90,now-last || 16)*(outgoing ? .011 : .006)) : 1;
      last=now;
      camera.position.lerp(desiredPosition,blend);
      look.lerp(desiredLook,blend);
      camera.lookAt(look);
      const active = focused ?? hovered;
      projectLabel(active);

      if (animate) {
        for (const roller of rollers) roller.rotateY(.012);
        monitorSignal.color.setHSL(.52,.55,.55 + Math.sin(now/1800)*.06);
        sheet.position.x = -3.15 + ((now/4300)%1)*6.3;
        beam.material.opacity=.09+(Math.sin(now/860)+1)*.028;
      }
      for (const [id,{indicator}] of targets) indicator.color.setHex(id===(outgoing?.id??active)?0x9affea:0x457480);
      renderer.render(scene,camera);
      if (animate) frame=requestAnimationFrame(render);
    }

    function update() {
      if (frame) cancelAnimationFrame(frame);
      frame=0;
      if (!entry.hidden && !document.hidden) {
        resize();
        last=performance.now()-16;
        frame=requestAnimationFrame(render);
      }
    }

    new ResizeObserver(update).observe(canvasHost);
    entry.classList.add('workshop-3d');
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([item]) => {
        inView = item.isIntersecting;
        if (!inView && outgoing) finishTravel();
        update();
      }).observe(entry);
    }
    return {point,update,invalidate() {
      if (!frame && !entry.hidden && !document.hidden && inView) frame=requestAnimationFrame(render);
    }};
  }

  syncMotion();
  syncRoute();
})();
