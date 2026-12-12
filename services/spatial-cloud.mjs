import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordedCameras } from './viewer-camera.mjs';

function makeTransform(transform) {
    const t = transform?.train_from_world;
    const m = t?.rotation?.matrix_3x3 || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const scale = Number.isFinite(t?.scale) ? t.scale : 1;
    const tr = Array.isArray(t?.translation) && t.translation.length === 3 ? t.translation : [0, 0, 0];
    return v => {
        const a0 = (m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2]) * scale + tr[0];
        const a1 = (m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2]) * scale + tr[1];
        const a2 = (m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]) * scale + tr[2];
        return [-a0, a2, a1];
    };
}

export function parsePoints3DBin(pointsPath, transform = null, { maxPoints = 60000 } = {}) {
    const b = readFileSync(pointsPath);
    if (b.length < 8) throw new Error('Plik points3D.bin jest pusty.');
    const totalCount = Number(b.readBigUInt64LE(0));
    if (!Number.isSafeInteger(totalCount) || totalCount < 0 || totalCount > 20_000_000) {
        throw new Error('Nieprawidłowa liczba punktów w points3D.bin.');
    }
    const map = makeTransform(transform);
    const stride = Math.max(1, Math.ceil(totalCount / Math.max(1, maxPoints)));
    const positions = [];
    const colors = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let offset = 8;

    for (let i = 0; i < totalCount; i++) {
        if (offset + 43 > b.length) throw new Error('Uszkodzony plik points3D.bin.');
        offset += 8; // point3D_id
        const x = b.readDoubleLE(offset);
        const y = b.readDoubleLE(offset + 8);
        const z = b.readDoubleLE(offset + 16);
        offset += 24;
        const r = b[offset];
        const g = b[offset + 1];
        const bl = b[offset + 2];
        offset += 3;
        offset += 8; // error
        const trackLen = Number(b.readBigUInt64LE(offset));
        offset += 8;
        if (!Number.isSafeInteger(trackLen) || trackLen < 0 || offset + trackLen * 8 > b.length) {
            throw new Error('Uszkodzony track w points3D.bin.');
        }
        offset += trackLen * 8;

        if (i % stride !== 0) continue;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        const [mx, my, mz] = map([x, y, z]);
        if (!Number.isFinite(mx) || !Number.isFinite(my) || !Number.isFinite(mz)) continue;

        positions.push(Number(mx.toFixed(4)), Number(my.toFixed(4)), Number(mz.toFixed(4)));
        colors.push(r, g, bl);
        if (mx < minX) minX = mx; if (my < minY) minY = my; if (mz < minZ) minZ = mz;
        if (mx > maxX) maxX = mx; if (my > maxY) maxY = my; if (mz > maxZ) maxZ = mz;
    }

    const pointCount = colors.length / 3;
    const bounds = pointCount > 0
        ? {
            min: [minX, minY, minZ],
            max: [maxX, maxY, maxZ],
            center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
            radius: Math.max(0.5, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2)
        }
        : { min: [-2, 0, -2], max: [2, 2, 2], center: [0, 1, 0], radius: 3 };

    return { positions, colors, totalCount, sampledCount: pointCount, bounds };
}

export function extractProjectSpatialCloud(projectBase, attempt) {
    const att = String(attempt || 1);
    const sparseDir = join(projectBase, 'reconstruction', att, 'sparse', '0');
    const pointsPath = join(sparseDir, 'points3D.bin');
    const imagesPath = join(sparseDir, 'images.bin');
    const transformPath = join(projectBase, 'splat', att, 'run', 'scene_transform.json');
    const transform = existsSync(transformPath) ? JSON.parse(readFileSync(transformPath, 'utf8')) : null;

    if (!existsSync(pointsPath)) return null;
    const cloud = parsePoints3DBin(pointsPath, transform);
    let cameras = [];
    if (existsSync(imagesPath)) {
        try {
            const raw = recordedCameras(imagesPath, transform);
            const cam0 = raw.filter(c => c.name.startsWith('cam0/'));
            const seq = cam0.length ? cam0 : raw;
            cameras = seq.map((c, index) => ({
                index,
                name: c.name,
                position: c.initial.position.map(v => Number(v.toFixed(4))),
                target: c.initial.target.map(v => Number(v.toFixed(4))),
                fov: c.initial.fov || 75
            }));
        } catch {
            cameras = [];
        }
    }
    return {
        source: 'colmap',
        attempt: Number(att),
        positions: cloud.positions,
        colors: cloud.colors,
        cameras,
        bounds: cloud.bounds,
        stats: {
            totalPoints: cloud.totalCount,
            sampledPoints: cloud.sampledCount,
            cameraCount: cameras.length
        }
    };
}

export function buildDemoSpace() {
    const positions = [];
    const colors = [];
    let seed = 1337;
    const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    };
    const pushPoint = (x, y, z, r, g, b, jitter = 0.018) => {
        positions.push(
            Number((x + (rand() - 0.5) * jitter).toFixed(4)),
            Number((y + (rand() - 0.5) * jitter).toFixed(4)),
            Number((z + (rand() - 0.5) * jitter).toFixed(4))
        );
        colors.push(
            Math.max(0, Math.min(255, Math.round(r + (rand() - 0.5) * 14))),
            Math.max(0, Math.min(255, Math.round(g + (rand() - 0.5) * 14))),
            Math.max(0, Math.min(255, Math.round(b + (rand() - 0.5) * 14)))
        );
    };

    // Room floor (7m x 5.4m) with subtle wood-plank tone
    for (let i = 0; i < 3600; i++) {
        const x = (rand() - 0.5) * 7.0;
        const z = (rand() - 0.5) * 5.4;
        const plank = Math.sin(z * 11) * 8;
        pushPoint(x, 0, z, 72 + plank, 58 + plank * 0.8, 48 + plank * 0.6, 0.012);
    }

    // Walls (left, right, back, partial front) with architectural window opening
    for (let i = 0; i < 3200; i++) {
        const wall = i % 4;
        const y = rand() * 2.9;
        if (wall === 0) {
            const x = (rand() - 0.5) * 7.0;
            // Window cutout on back wall
            if (x > -1.4 && x < 1.4 && y > 0.9 && y < 2.2) {
                pushPoint(x, y, -2.7, 138, 178, 232, 0.02);
            } else {
                pushPoint(x, y, -2.7, 206, 210, 224, 0.016);
            }
        } else if (wall === 1) {
            const z = (rand() - 0.5) * 5.4;
            pushPoint(-3.5, y, z, 182, 186, 202, 0.016);
        } else if (wall === 2) {
            const z = (rand() - 0.5) * 5.4;
            pushPoint(3.5, y, z, 188, 192, 208, 0.016);
        } else {
            const x = (rand() - 0.5) * 7.0;
            if (Math.abs(x) > 1.2) pushPoint(x, y, 2.7, 174, 178, 196, 0.016);
        }
    }

    // Central studio table (wood top + dark legs)
    for (let i = 0; i < 1200; i++) {
        const x = (rand() - 0.5) * 2.0;
        const z = (rand() - 0.5) * 1.1;
        pushPoint(x, 0.76, z, 158, 118, 82, 0.012);
    }
    for (const [lx, lz] of [[-0.9, -0.45], [0.9, -0.45], [-0.9, 0.45], [0.9, 0.45]]) {
        for (let i = 0; i < 90; i++) {
            pushPoint(lx, rand() * 0.75, lz, 42, 46, 58, 0.025);
        }
    }

    // Two studio chairs around the table
    for (const [cx, cz, dir] of [[-0.55, 0.88, -1], [0.55, -0.88, 1]]) {
        for (let i = 0; i < 350; i++) {
            const sx = cx + (rand() - 0.5) * 0.48;
            const sz = cz + (rand() - 0.5) * 0.48;
            pushPoint(sx, 0.46, sz, 112, 146, 212, 0.015);
            if (i < 160) {
                pushPoint(sx, 0.46 + rand() * 0.48, cz - dir * 0.22, 102, 134, 198, 0.015);
            }
        }
    }

    // Bookshelf / equipment rack against right wall
    for (let shelf = 0; shelf < 4; shelf++) {
        const sy = 0.35 + shelf * 0.55;
        for (let i = 0; i < 220; i++) {
            pushPoint(3.15 + (rand() - 0.5) * 0.45, sy, -0.4 + (rand() - 0.5) * 1.6, 86, 92, 112, 0.014);
        }
    }

    // Glowing ceiling ring / studio light fixture
    for (let i = 0; i < 450; i++) {
        const a = (i / 450) * Math.PI * 2;
        const r = 0.65 + (rand() - 0.5) * 0.06;
        pushPoint(Math.cos(a) * r, 2.55, Math.sin(a) * r, 186, 168, 255, 0.015);
    }

    // Insta360 walking loop trajectory (24 camera poses circling the table)
    const cameras = [];
    const camCount = 24;
    for (let i = 0; i < camCount; i++) {
        const t = (i / camCount) * Math.PI * 2;
        const nextT = ((i + 1) / camCount) * Math.PI * 2;
        const px = Math.cos(t) * 2.15;
        const pz = Math.sin(t) * 1.65;
        const py = 1.48 + Math.sin(t * 2) * 0.04;
        const nx = Math.cos(nextT) * 2.15;
        const nz = Math.sin(nextT) * 1.65;
        cameras.push({
            index: i,
            name: `cam0/frame-${String(i + 1).padStart(4, '0')}.jpg`,
            position: [Number(px.toFixed(4)), Number(py.toFixed(4)), Number(pz.toFixed(4))],
            target: [Number((nx * 0.6).toFixed(4)), 1.05, Number((nz * 0.6).toFixed(4))],
            fov: 75
        });
    }

    return {
        source: 'demo-insta360-loft',
        attempt: 1,
        positions,
        colors,
        cameras,
        bounds: {
            min: [-3.5, 0, -2.7],
            max: [3.5, 2.9, 2.7],
            center: [0, 1.15, 0],
            radius: 4.6
        },
        stats: {
            totalPoints: colors.length / 3,
            sampledPoints: colors.length / 3,
            cameraCount: cameras.length
        }
    };
}
