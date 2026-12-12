// Built-in WebGL2 3D Space Visualizer for AI Evolution 360 Studio
// Renders COLMAP/demo point clouds, Insta360 camera trajectories, GLB 2.0 meshes, and scene.json objects.

const POINT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aCol;
uniform mat4 uMVP;
uniform float uPointSize;
uniform float uPixelRatio;
out vec3 vCol;
out float vDepth;
void main() {
    vec4 pos = uMVP * vec4(aPos, 1.0);
    gl_Position = pos;
    float dist = max(0.35, pos.w);
    gl_PointSize = clamp((uPointSize * uPixelRatio) / dist, 1.8, 18.0);
    vCol = aCol;
    vDepth = pos.w;
}`;

const POINT_FS = `#version 300 es
precision mediump float;
in vec3 vCol;
in float vDepth;
out vec4 fragColor;
void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float alpha = smoothstep(1.0, 0.25, r2);
    float fog = clamp(1.0 - max(0.0, vDepth - 14.0) / 45.0, 0.25, 1.0);
    fragColor = vec4(vCol * fog, alpha * 0.92);
}`;

const LINE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aCol;
uniform mat4 uMVP;
out vec3 vCol;
void main() {
    gl_Position = uMVP * vec4(aPos, 1.0);
    vCol = aCol;
}`;

const LINE_FS = `#version 300 es
precision mediump float;
in vec3 vCol;
uniform float uAlpha;
out vec4 fragColor;
void main() {
    fragColor = vec4(vCol, uAlpha);
}`;

const MESH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec3 aCol;
uniform mat4 uMVP;
uniform mat4 uModel;
out vec3 vNorm;
out vec3 vCol;
void main() {
    gl_Position = uMVP * vec4(aPos, 1.0);
    vNorm = mat3(uModel) * aNorm;
    vCol = aCol;
}`;

const MESH_FS = `#version 300 es
precision mediump float;
in vec3 vNorm;
in vec3 vCol;
uniform vec4 uBaseColor;
out vec4 fragColor;
void main() {
    vec3 n = normalize(vNorm + vec3(0.0001));
    vec3 light1 = normalize(vec3(0.5, 0.85, 0.4));
    vec3 light2 = normalize(vec3(-0.6, 0.3, -0.5));
    float diff = max(dot(n, light1), 0.0) * 0.72 + max(dot(n, light2), 0.0) * 0.28;
    float hemi = 0.28 + 0.16 * n.y;
    vec3 col = vCol * uBaseColor.rgb * (hemi + diff);
    fragColor = vec4(col, uBaseColor.a);
}`;

function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
}

function link(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
}

function mat4Identity() {
    return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

function mat4Mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
            o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
    }
    return o;
}

function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1 / Math.tan(fovRad / 2), nf = 1 / (near - far);
    return new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) * nf, -1,
        0, 0, 2 * far * near * nf, 0
    ]);
}

function mat4LookAt(eye, target, up = [0, 1, 0]) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
        xx, yx, zx, 0,
        xy, yy, zy, 0,
        xz, yz, zz, 0,
        -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
        -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
        -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
        1
    ]);
}

function mat4TRS(pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
    const [rx, ry, rz] = rot;
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    const m00 = cy * cz * scale[0];
    const m01 = (sx * sy * cz + cx * sz) * scale[0];
    const m02 = (-cx * sy * cz + sx * sz) * scale[0];
    const m10 = -cy * sz * scale[1];
    const m11 = (-sx * sy * sz + cx * cz) * scale[1];
    const m12 = (cx * sy * sz + sx * cz) * scale[1];
    const m20 = sy * scale[2];
    const m21 = -sx * cy * scale[2];
    const m22 = cx * cy * scale[2];
    return new Float32Array([
        m00, m01, m02, 0,
        m10, m11, m12, 0,
        m20, m21, m22, 0,
        pos[0], pos[1], pos[2], 1
    ]);
}

function parseGlb(buffer) {
    const dv = new DataView(buffer);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Nieprawidłowy plik GLB.');
    let offset = 12, json = null, bin = null;
    while (offset < buffer.byteLength) {
        const len = dv.getUint32(offset, true);
        const type = dv.getUint32(offset + 4, true);
        const data = buffer.slice(offset + 8, offset + 8 + len);
        if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data));
        else if (type === 0x004e4942) bin = data;
        offset += 8 + len;
    }
    if (!json || !bin) throw new Error('Brak geometrii w pliku GLB.');

    const accessorData = idx => {
        const acc = json.accessors[idx];
        const bv = json.bufferViews[acc.bufferView];
        const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
        const compCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
        const stride = bv.byteStride || 0;
        const count = acc.count;
        const view = new DataView(bin);
        const out = acc.componentType === 5125 ? new Uint32Array(count * compCount)
            : acc.componentType === 5123 ? new Uint16Array(count * compCount)
            : new Float32Array(count * compCount);
        const step = stride || compCount * (acc.componentType === 5126 ? 4 : acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : 1);
        for (let i = 0; i < count; i++) {
            const base = byteOffset + i * step;
            for (let k = 0; k < compCount; k++) {
                if (acc.componentType === 5126) out[i * compCount + k] = view.getFloat32(base + k * 4, true);
                else if (acc.componentType === 5125) out[i * compCount + k] = view.getUint32(base + k * 4, true);
                else if (acc.componentType === 5123) out[i * compCount + k] = view.getUint16(base + k * 2, true);
                else if (acc.componentType === 5121) out[i * compCount + k] = view.getUint8(base + k) / 255;
            }
        }
        return { data: out, count, compCount };
    };

    const primitives = [];
    for (const mesh of json.meshes || []) {
        for (const prim of mesh.primitives || []) {
            if (prim.attributes?.POSITION === undefined) continue;
            const pos = accessorData(prim.attributes.POSITION).data;
            const norm = prim.attributes.NORMAL !== undefined ? accessorData(prim.attributes.NORMAL).data : new Float32Array(pos.length).fill(0).map((_, i) => i % 3 === 1 ? 1 : 0);
            let col;
            if (prim.attributes.COLOR_0 !== undefined) {
                const raw = accessorData(prim.attributes.COLOR_0);
                col = new Float32Array((pos.length / 3) * 3);
                for (let i = 0; i < pos.length / 3; i++) {
                    col[i * 3] = raw.data[i * raw.compCount];
                    col[i * 3 + 1] = raw.data[i * raw.compCount + 1];
                    col[i * 3 + 2] = raw.data[i * raw.compCount + 2];
                }
            } else {
                col = new Float32Array(pos.length).fill(1);
            }
            const indices = prim.indices !== undefined ? accessorData(prim.indices).data : null;
            const mat = prim.material !== undefined ? json.materials?.[prim.material] : null;
            const baseColor = mat?.pbrMetallicRoughness?.baseColorFactor || [0.85, 0.87, 0.96, 1.0];
            primitives.push({ pos, norm, col, indices, baseColor });
        }
    }
    return primitives;
}

export function createSpaceViewer({ container, space, onFrame }) {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;';
    container.replaceChildren(canvas);

    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('Przeglądarka nie obsługuje WebGL2.');

    const pointProg = link(gl, POINT_VS, POINT_FS);
    const lineProg = link(gl, LINE_VS, LINE_FS);
    const meshProg = link(gl, MESH_VS, MESH_FS);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const listeners = new Map();
    const emit = (ev, val) => (listeners.get(ev) || []).forEach(fn => fn(val));

    const bounds = space.bounds || { min: [-3, 0, -3], max: [3, 2.5, 3], center: [0, 1.1, 0], radius: 4 };
    const cameras = space.cameras || [];
    const state = {
        cameraMode: 'orbit',
        loaded: true,
        inputEnabled: true,
        performanceMode: false,
        walking: false,
        walkProgress: 0
    };
    const layers = { cloud: true, trajectory: true, grid: true, mesh: true, objects: true };

    // Camera state
    let yaw = 0.65, pitch = 0.38, distance = Math.max(2.5, bounds.radius * 1.45);
    let target = [...bounds.center];
    let eye = [0, 1.6, 4];
    let fov = 62;
    let activeCamIndex = 0;

    function syncEyeFromOrbit() {
        const cp = Math.cos(pitch), sp = Math.sin(pitch);
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        eye = [
            target[0] + distance * cp * sy,
            target[1] + distance * sp,
            target[2] + distance * cp * cy
        ];
    }
    syncEyeFromOrbit();

    // Build Point Cloud VAO
    const posArr = new Float32Array(space.positions || []);
    const colArr = new Float32Array((space.colors || []).length);
    for (let i = 0; i < (space.colors || []).length; i++) colArr[i] = space.colors[i] / 255;
    const pointCount = posArr.length / 3;

    const cloudVao = gl.createVertexArray();
    gl.bindVertexArray(cloudVao);
    const cloudPosBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cloudPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const cloudColBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cloudColBuf);
    gl.bufferData(gl.ARRAY_BUFFER, colArr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    // Build Grid VAO
    const gridPos = [], gridCol = [];
    const floorY = bounds.min[1];
    const gridSpan = Math.ceil(Math.max(4, bounds.radius * 1.3));
    for (let i = -gridSpan; i <= gridSpan; i++) {
        const major = i === 0;
        const c = major ? [0.42, 0.39, 0.72] : [0.18, 0.21, 0.34];
        gridPos.push(-gridSpan, floorY, i, gridSpan, floorY, i);
        gridPos.push(i, floorY, -gridSpan, i, floorY, gridSpan);
        for (let k = 0; k < 4; k++) gridCol.push(...c);
    }
    const gridVao = gl.createVertexArray();
    gl.bindVertexArray(gridVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gridPos), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gridCol), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    const gridVertCount = gridPos.length / 3;

    // Build Trajectory VAO
    const trajPos = [], trajCol = [];
    for (let i = 0; i < cameras.length; i++) {
        const p = cameras[i].position;
        trajPos.push(p[0], p[1], p[2]);
        const t = cameras.length > 1 ? i / (cameras.length - 1) : 0;
        trajCol.push(0.48 + 0.35 * t, 0.65 - 0.1 * t, 1.0);
    }
    const trajVao = gl.createVertexArray();
    gl.bindVertexArray(trajVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(trajPos), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(trajCol), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    // Wireframe unit cube for scene.json objects without GLB
    const boxVerts = new Float32Array([
        -0.5,-0.5,-0.5, 0.5,-0.5,-0.5,  0.5,-0.5,-0.5, 0.5,-0.5,0.5,  0.5,-0.5,0.5, -0.5,-0.5,0.5,  -0.5,-0.5,0.5, -0.5,-0.5,-0.5,
        -0.5, 0.5,-0.5, 0.5, 0.5,-0.5,  0.5, 0.5,-0.5, 0.5, 0.5,0.5,  0.5, 0.5,0.5, -0.5, 0.5,0.5,  -0.5, 0.5,0.5, -0.5, 0.5,-0.5,
        -0.5,-0.5,-0.5,-0.5, 0.5,-0.5,  0.5,-0.5,-0.5, 0.5, 0.5,-0.5,  0.5,-0.5,0.5, 0.5, 0.5,0.5,  -0.5,-0.5,0.5, -0.5, 0.5,0.5
    ]);
    const boxCols = new Float32Array(24 * 3);
    for (let i = 0; i < 24; i++) { boxCols[i*3] = 0.72; boxCols[i*3+1] = 0.63; boxCols[i*3+2] = 1.0; }
    const boxVao = gl.createVertexArray();
    gl.bindVertexArray(boxVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, boxVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, boxCols, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    let meshPrimitives = [];
    let sceneObjects = [];
    const objectMeshes = new Map();

    function uploadPrimitives(prims) {
        return prims.map(p => {
            const vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
            gl.bufferData(gl.ARRAY_BUFFER, p.pos, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
            gl.bufferData(gl.ARRAY_BUFFER, p.norm, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
            gl.bufferData(gl.ARRAY_BUFFER, p.col, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
            let indexType = null, count = p.pos.length / 3;
            if (p.indices) {
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.indices, gl.STATIC_DRAW);
                indexType = p.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
                count = p.indices.length;
            }
            return { vao, indexType, count, baseColor: p.baseColor };
        });
    }

    async function loadGlb(url) {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Nie udało się pobrać modelu GLB.');
        const prims = parseGlb(await res.arrayBuffer());
        meshPrimitives = uploadPrimitives(prims);
    }

    async function setSceneObjects(objects, resolveUrl) {
        sceneObjects = (objects || []).filter(o => o.visible !== false);
        for (const obj of sceneObjects) {
            const url = resolveUrl ? resolveUrl(obj) : null;
            if (url && !objectMeshes.has(url)) {
                objectMeshes.set(url, 'loading');
                try {
                    const res = await fetch(url);
                    if (res.ok) objectMeshes.set(url, uploadPrimitives(parseGlb(await res.arrayBuffer())));
                } catch { objectMeshes.delete(url); }
            }
        }
    }

    // Input handling
    let dragging = false, dragButton = 0, lastX = 0, lastY = 0;
    const keys = new Set();

    const onPointerDown = e => {
        if (!state.inputEnabled) return;
        dragging = true; dragButton = e.button; lastX = e.clientX; lastY = e.clientY;
        canvas.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = e => {
        if (!dragging || !state.inputEnabled) return;
        const dx = e.clientX - lastX, dy = e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY;
        if (state.walking) { state.walking = false; emit('walk:changed', false); }
        if (state.cameraMode === 'orbit' && (dragButton === 1 || e.shiftKey)) {
            const panScale = distance * 0.0016;
            const cy = Math.cos(yaw), sy = Math.sin(yaw);
            target[0] -= dx * cy * panScale;
            target[2] += dx * sy * panScale;
            target[1] += dy * panScale;
            syncEyeFromOrbit();
        } else if (state.cameraMode === 'orbit') {
            yaw -= dx * 0.0065;
            pitch = Math.max(-1.45, Math.min(1.45, pitch + dy * 0.0065));
            syncEyeFromOrbit();
        } else {
            yaw -= dx * 0.0045;
            pitch = Math.max(-1.45, Math.min(1.45, pitch - dy * 0.0045));
            const cp = Math.cos(pitch), sp = Math.sin(pitch);
            target = [eye[0] - cp * Math.sin(yaw), eye[1] + sp, eye[2] - cp * Math.cos(yaw)];
        }
    };
    const onPointerUp = () => { dragging = false; };
    const onWheel = e => {
        if (!state.inputEnabled) return;
        e.preventDefault();
        if (state.cameraMode === 'orbit') {
            distance = Math.max(0.4, Math.min(80, distance * Math.exp(e.deltaY * 0.0011)));
            syncEyeFromOrbit();
        } else {
            const dir = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
            const len = Math.hypot(...dir) || 1;
            const step = -e.deltaY * 0.004;
            for (let i = 0; i < 3; i++) { eye[i] += (dir[i] / len) * step; target[i] += (dir[i] / len) * step; }
        }
    };
    const onContextMenu = e => e.preventDefault();
    const onKeyDown = e => { if (state.inputEnabled) keys.add(e.code); };
    const onKeyUp = e => keys.delete(e.code);

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    let rafId = 0, disposed = false, lastTime = performance.now(), fpsFrames = 0, fpsTimer = performance.now(), currentFps = 0;

    function stepMovement(dt) {
        if (state.walking && cameras.length > 1) {
            state.walkProgress = (state.walkProgress + dt * 0.065) % 1;
            const f = state.walkProgress * (cameras.length - 1);
            const i0 = Math.floor(f), i1 = Math.min(cameras.length - 1, i0 + 1), frac = f - i0;
            const c0 = cameras[i0], c1 = cameras[i1];
            eye = [0, 1, 2].map(k => c0.position[k] + (c1.position[k] - c0.position[k]) * frac);
            target = [0, 1, 2].map(k => c0.target[k] + (c1.target[k] - c0.target[k]) * frac);
            return;
        }
        if (state.cameraMode !== 'fly' || !state.inputEnabled || !keys.size) return;
        const speed = (keys.has('ShiftLeft') ? 4.5 : 2.1) * dt;
        const fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
        const fl = Math.hypot(fx, fy, fz) || 1;
        const fwd = [fx / fl, fy / fl, fz / fl];
        const rx = -fwd[2], rz = fwd[0], rl = Math.hypot(rx, rz) || 1;
        const right = [rx / rl, 0, rz / rl];
        const move = [0, 0, 0];
        if (keys.has('KeyW') || keys.has('ArrowUp')) for (let i = 0; i < 3; i++) move[i] += fwd[i] * speed;
        if (keys.has('KeyS') || keys.has('ArrowDown')) for (let i = 0; i < 3; i++) move[i] -= fwd[i] * speed;
        if (keys.has('KeyD') || keys.has('ArrowRight')) for (let i = 0; i < 3; i++) move[i] += right[i] * speed;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) for (let i = 0; i < 3; i++) move[i] -= right[i] * speed;
        if (keys.has('KeyE')) move[1] += speed;
        if (keys.has('KeyQ')) move[1] -= speed;
        for (let i = 0; i < 3; i++) { eye[i] += move[i]; target[i] += move[i]; }
    }

    function render(now) {
        if (disposed) return;
        const dt = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;
        fpsFrames++;
        if (now - fpsTimer >= 500) {
            currentFps = Math.round((fpsFrames * 1000) / (now - fpsTimer));
            fpsFrames = 0; fpsTimer = now;
            onFrame?.(currentFps);
        }
        stepMovement(dt);

        const dpr = state.performanceMode ? 1 : Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
        const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.043, 0.047, 0.086, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        const proj = mat4Perspective((fov * Math.PI) / 180, w / h, 0.05, 160);
        const view = mat4LookAt(eye, target);
        const vp = mat4Mul(proj, view);

        if (layers.grid) {
            gl.useProgram(lineProg);
            gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uMVP'), false, vp);
            gl.uniform1f(gl.getUniformLocation(lineProg, 'uAlpha'), 0.48);
            gl.bindVertexArray(gridVao);
            gl.drawArrays(gl.LINES, 0, gridVertCount);
        }

        if (layers.cloud && pointCount > 0) {
            gl.useProgram(pointProg);
            gl.uniformMatrix4fv(gl.getUniformLocation(pointProg, 'uMVP'), false, vp);
            gl.uniform1f(gl.getUniformLocation(pointProg, 'uPointSize'), state.performanceMode ? 14.0 : 21.0);
            gl.uniform1f(gl.getUniformLocation(pointProg, 'uPixelRatio'), dpr);
            gl.bindVertexArray(cloudVao);
            gl.drawArrays(gl.POINTS, 0, pointCount);
        }

        if (layers.trajectory && cameras.length > 0) {
            gl.useProgram(lineProg);
            gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uMVP'), false, vp);
            gl.uniform1f(gl.getUniformLocation(lineProg, 'uAlpha'), 0.9);
            gl.bindVertexArray(trajVao);
            if (cameras.length > 1) gl.drawArrays(gl.LINE_STRIP, 0, cameras.length);
            gl.useProgram(pointProg);
            gl.uniformMatrix4fv(gl.getUniformLocation(pointProg, 'uMVP'), false, vp);
            gl.uniform1f(gl.getUniformLocation(pointProg, 'uPointSize'), 26.0);
            gl.uniform1f(gl.getUniformLocation(pointProg, 'uPixelRatio'), dpr);
            gl.drawArrays(gl.POINTS, 0, cameras.length);
        }

        if (layers.mesh && meshPrimitives.length) {
            gl.useProgram(meshProg);
            const ident = mat4Identity();
            gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uMVP'), false, vp);
            gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uModel'), false, ident);
            for (const p of meshPrimitives) {
                gl.uniform4fv(gl.getUniformLocation(meshProg, 'uBaseColor'), new Float32Array(p.baseColor));
                gl.bindVertexArray(p.vao);
                if (p.indexType) gl.drawElements(gl.TRIANGLES, p.count, p.indexType, 0);
                else gl.drawArrays(gl.TRIANGLES, 0, p.count);
            }
        }

        if (layers.objects && sceneObjects.length) {
            for (const obj of sceneObjects) {
                const tr = obj.transform || {};
                const model = mat4TRS(tr.position || [0, 0, 0], tr.rotation || [0, 0, 0], tr.scale || [1, 1, 1]);
                const mvp = mat4Mul(vp, model);
                const cached = obj._meshUrl && objectMeshes.get(obj._meshUrl);
                if (Array.isArray(cached) && cached.length) {
                    gl.useProgram(meshProg);
                    gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uMVP'), false, mvp);
                    gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uModel'), false, model);
                    for (const p of cached) {
                        gl.uniform4fv(gl.getUniformLocation(meshProg, 'uBaseColor'), new Float32Array(p.baseColor));
                        gl.bindVertexArray(p.vao);
                        if (p.indexType) gl.drawElements(gl.TRIANGLES, p.count, p.indexType, 0);
                        else gl.drawArrays(gl.TRIANGLES, 0, p.count);
                    }
                } else {
                    gl.useProgram(lineProg);
                    gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uMVP'), false, mvp);
                    gl.uniform1f(gl.getUniformLocation(lineProg, 'uAlpha'), 0.95);
                    gl.bindVertexArray(boxVao);
                    gl.drawArrays(gl.LINES, 0, 24);
                }
            }
        }

        rafId = requestAnimationFrame(render);
    }
    rafId = requestAnimationFrame(render);

    return {
        state,
        layers,
        app: { stats: { frame: { get fps() { return currentFps; } } } },
        events: {
            on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
            once(ev, fn) { const w = v => { fn(v); listeners.set(ev, (listeners.get(ev) || []).filter(f => f !== w)); }; this.on(ev, w); }
        },
        setCameraMode(mode) {
            state.cameraMode = mode;
            emit('cameraMode:changed', mode);
        },
        frameScene() {
            state.walking = false; emit('walk:changed', false);
            state.cameraMode = 'orbit'; emit('cameraMode:changed', 'orbit');
            target = [...bounds.center];
            yaw = 0.65; pitch = 0.42; distance = Math.max(2.5, bounds.radius * 1.45);
            syncEyeFromOrbit();
        },
        resetCamera() {
            state.walking = false; emit('walk:changed', false);
            if (cameras.length) {
                const c = cameras[Math.min(activeCamIndex, cameras.length - 1)];
                eye = [...c.position]; target = [...c.target];
                state.cameraMode = 'fly'; emit('cameraMode:changed', 'fly');
            } else {
                this.frameScene();
            }
        },
        selectAnnotation(idx) {
            if (!cameras.length) return;
            state.walking = false; emit('walk:changed', false);
            const camIdx = Math.floor(idx / 2) % cameras.length;
            activeCamIndex = camIdx;
            const c = cameras[camIdx];
            eye = [...c.position];
            if (idx % 2 === 1) {
                target = c.position.map((v, k) => 2 * v - c.target[k]);
            } else {
                target = [...c.target];
            }
            state.cameraMode = 'fly'; emit('cameraMode:changed', 'fly');
        },
        toggleWalk() {
            if (cameras.length < 2) return false;
            state.walking = !state.walking;
            if (state.walking) { state.cameraMode = 'fly'; emit('cameraMode:changed', 'fly'); }
            emit('walk:changed', state.walking);
            return state.walking;
        },
        setLayer(name, visible) {
            if (name in layers) layers[name] = Boolean(visible);
        },
        loadGlb,
        setSceneObjects,
        destroy() {
            disposed = true;
            cancelAnimationFrame(rafId);
            canvas.removeEventListener('pointerdown', onPointerDown);
            canvas.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            canvas.removeEventListener('wheel', onWheel);
            canvas.removeEventListener('contextmenu', onContextMenu);
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('keyup', onKeyUp);
            container.replaceChildren();
        }
    };
}
