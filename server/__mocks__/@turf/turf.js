// Manual Jest mock for @turf/turf.
// The real package ships TypeScript source that Jest can't parse without a
// babel/ts-jest pipeline this project doesn't otherwise need. Only the two
// functions geoUtils.js actually uses are reimplemented, via a standard
// ray-casting point-in-polygon check, so tests exercising that code path
// still behave correctly.

const point = (coords) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: coords } });

const pointInRing = ([x, y], ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        const intersects = (yi > y) !== (yj > y) &&
            x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
        if (intersects) inside = !inside;
    }
    return inside;
};

const booleanPointInPolygon = (pt, feature) => {
    const coords = pt.geometry.coordinates;
    const geometry = feature.geometry || feature;

    if (geometry.type === 'Polygon') {
        const [outer, ...holes] = geometry.coordinates;
        if (!pointInRing(coords, outer)) return false;
        return !holes.some((hole) => pointInRing(coords, hole));
    }

    if (geometry.type === 'MultiPolygon') {
        return geometry.coordinates.some(([outer, ...holes]) => {
            if (!pointInRing(coords, outer)) return false;
            return !holes.some((hole) => pointInRing(coords, hole));
        });
    }

    return false;
};

module.exports = { point, booleanPointInPolygon };
