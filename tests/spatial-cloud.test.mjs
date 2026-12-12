import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parsePoints3DBin, extractProjectSpatialCloud, buildDemoSpace } from '../services/spatial-cloud.mjs';

function buildPoints3DBin(points) {
    const recordSizes = points.map(p => 8 + 24 + 3 + 8 + 8 + p.track.length * 8);
    const totalSize = 8 + recordSizes.reduce((a, b) => a + b, 0);
    const buf = Buffer.alloc(totalSize);
    let offset = 0;
    buf.writeBigUInt64LE(BigInt(points.length), offset);
    offset += 8;
    for (const p of points) {
        buf.writeBigUInt64LE(BigInt(p.id), offset); offset += 8;
        buf.writeDoubleLE(p.xyz[0], offset);
        buf.writeDoubleLE(p.xyz[1], offset + 8);
        buf.writeDoubleLE(p.xyz[2], offset + 16);
        offset += 24;
        buf[offset++] = p.rgb[0];
        buf[offset++] = p.rgb[1];
        buf[offset++] = p.rgb[2];
        buf.writeDoubleLE(p.error ?? 0.5, offset); offset += 8;
        buf.writeBigUInt64LE(BigInt(p.track.length), offset); offset += 8;
        for (const [imgId, pt2d] of p.track) {
            buf.writeUInt32LE(imgId, offset);
            buf.writeUInt32LE(pt2d, offset + 4);
            offset += 8;
        }
    }
    return buf;
}

test('parsePoints3DBin parses COLMAP binary points, applies transform and computes bounds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloud-test-'));
    try {
        const pointsPath = join(dir, 'points3D.bin');
        writeFileSync(pointsPath, buildPoints3DBin([
            { id: 1, xyz: [1, 2, 3], rgb: [200, 100, 50], track: [[1, 0], [2, 1]] },
            { id: 2, xyz: [-2, 4, 1], rgb: [10, 20, 30], track: [[1, 3]] }
        ]));
        const transform = {
            train_from_world: {
                scale: 2,
                rotation: { matrix_3x3: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] },
                translation: [0, 0, 0]
            }
        };
        const cloud = parsePoints3DBin(pointsPath, transform);
        assert.equal(cloud.totalCount, 2);
        assert.equal(cloud.sampledCount, 2);
        // (-x, z, y) after scale 2: [1,2,3] -> [2,4,6] -> [-2, 6, 4]
        assert.deepEqual(cloud.positions.slice(0, 3), [-2, 6, 4]);
        assert.deepEqual(cloud.colors.slice(0, 3), [200, 100, 50]);
        assert.deepEqual(cloud.positions.slice(3, 6), [4, 2, 8]);
        assert.equal(cloud.bounds.min[0], -2);
        assert.equal(cloud.bounds.max[0], 4);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('extractProjectSpatialCloud returns null when sparse reconstruction is missing and reads points when present', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloud-proj-'));
    try {
        assert.equal(extractProjectSpatialCloud(dir, 1), null);
        const sparse = join(dir, 'reconstruction', '1', 'sparse', '0');
        mkdirSync(sparse, { recursive: true });
        writeFileSync(join(sparse, 'points3D.bin'), buildPoints3DBin([
            { id: 1, xyz: [0.5, 1.0, -0.5], rgb: [255, 255, 255], track: [] }
        ]));
        const result = extractProjectSpatialCloud(dir, 1);
        assert.equal(result.source, 'colmap');
        assert.equal(result.stats.totalPoints, 1);
        assert.deepEqual(result.positions, [-0.5, -0.5, 1]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('buildDemoSpace generates valid synthetic Insta360 3D space with camera trajectory', () => {
    const demo = buildDemoSpace();
    assert.equal(demo.source, 'demo-insta360-loft');
    assert.ok(demo.stats.sampledPoints > 5000);
    assert.equal(demo.positions.length, demo.colors.length);
    assert.equal(demo.cameras.length, 24);
    assert.equal(demo.bounds.center.length, 3);
});
