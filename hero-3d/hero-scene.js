// Draws the hero shape as an SVG: the scene is line art with a handful of flat
// faces, so projecting it by hand every frame is cheaper than an engine, and the
// page gets the drawing in a couple of kilobytes instead of a megabyte.
import { params, buildShape, W, H, setVariant as applyVariant, lineWidth } from "./hero-shape.js?v=10";

export { params };

const NS = "http://www.w3.org/2000/svg";
const INK = "#24221f";
const PAPER = "#ffffff";

function svgEl(name, attrs) {
    const node = document.createElementNS(NS, name);
    for (const key in attrs) node.setAttribute(key, attrs[key]);
    return node;
}

// A tenth of a scene unit is a twelfth of a pixel on screen: past that the digits
// only make the path string longer.
const round = (v) => Math.round(v * 10) / 10;

// Orthographic: turn the point, then keep two of its three numbers. Screen y is
// negated because SVG counts downwards; the third row is the depth, which only
// the faces need, to know which of them is in front.
function scenePaths(shape, ax, ay, turn) {
    const ca = Math.cos(ax);
    const sa = Math.sin(ax);
    const cb = Math.cos(ay);
    const sb = Math.sin(ay);
    const xx = cb;
    const xz = sb;
    const yx = -sa * sb;
    const yy = -ca;
    const yz = sa * cb;
    const zx = -ca * sb;
    const zy = sa;
    const zz = ca * cb;

    const { start, cubics, n } = shape.line;
    const xy = (x, y, z) =>
        round(xx * x + xz * z) + " " + round(yx * x + yy * y + yz * z);
    const line = ["M" + xy(start[0], start[1], start[2])];
    for (let i = 0, k = 0; k < n; k++, i += 9) {
        line.push(
            "C" +
                xy(cubics[i], cubics[i + 1], cubics[i + 2]) +
                " " +
                xy(cubics[i + 3], cubics[i + 4], cubics[i + 5]) +
                " " +
                xy(cubics[i + 6], cubics[i + 7], cubics[i + 8])
        );
    }

    const tris = shape.star.tris;
    const core = shape.star.core;
    // Turn about the vertical axis, before the view. The poles then swing from
    // the front to the back, so the silhouette changes and the ball reads as a
    // volume. Scene z points at the viewer, and a turn about it stays flat.
    // At rest the angle is zero and the silhouette is the drawing.
    const turnOn = !!turn && Math.abs(turn) > 1e-4;
    const ct = turnOn ? Math.cos(turn) : 1;
    const st = turnOn ? Math.sin(turn) : 0;
    const ox = core[0];
    const oz = core[2];
    const blades = [];
    for (let i = 0; i < tris.length; i += 9) {
        const p = new Array(3);
        for (let v = 0; v < 3; v++) {
            let x = tris[i + v * 3];
            const y = tris[i + v * 3 + 1];
            let z = tris[i + v * 3 + 2];
            if (turnOn) {
                const dx = x - ox;
                const dz = z - oz;
                x = ox + dx * ct + dz * st;
                z = oz - dx * st + dz * ct;
            }
            p[v] = [xx * x + xz * z, yx * x + yy * y + yz * z];
        }
        // One path, one fill: a back face wound the other way would punch a hole
        // in the spike in front of it. Skip those, and the rest is the silhouette.
        const area =
            (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
        if (area <= 0) continue;
        blades.push(
            "M" +
                round(p[0][0]) +
                " " +
                round(p[0][1]) +
                "L" +
                round(p[1][0]) +
                " " +
                round(p[1][1]) +
                "L" +
                round(p[2][0]) +
                " " +
                round(p[2][1]) +
                "Z"
        );
    }

    const kinds = shape.faceKinds;
    const faces = shape.faces
        .map((face, i) => {
            let depth = 0;
            let out = "";
            for (let v = 0; v < 3; v++) {
                const [x, y, z] = face[v];
                depth += zx * x + zy * y + zz * z;
                out +=
                    (v ? "L" : "M") +
                    round(xx * x + xz * z) +
                    " " +
                    round(yx * x + yy * y + yz * z);
            }
            return { depth, d: out + "Z", kind: kinds ? kinds[i] : "wing" };
        })
        .sort((a, b) => a.depth - b.depth);

    return {
        line: line.join(""),
        star: blades.join(""),
        core: {
            cx: round(xx * core[0] + xz * core[2]),
            cy: round(yx * core[0] + yy * core[1] + yz * core[2]),
            r: round(shape.star.coreR),
        },
        faces,
    };
}

function strokeAttrs(width) {
    return `stroke="${INK}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;
}

// Hover colour. The run crosses itself, so a gradient along it is many short
// stretches: each keeps the colour of its own place, and a later stretch is
// drawn over an earlier one where they cross. The colours are the reference
// ribbon: red at the star, then orange, yellow, green, cyan and blue, purple
// at the dart. While the colour is showing the line is WASH_WIDTH times the
// black stroke, and it thins back as the colour fades. The dart keeps its own
// stroke until the run arrives, then the stroke thins and the faces become paper
// in the last hue. On the straight run into the dart the same hue lightens toward white.
// Next to the star the same hue darkens, so the line separates from the star.
// Coloured stroke over the black one, at full strength. It was six; eight is the
// next step up and still leaves the coil readable.
const WASH_WIDTH = 8;
const WASH_REVEAL_MS = 2000;
const WASH_FADE_MS = 500;
const WASH_STEP = 42;
// The straight run lightens a lot over a short length, so the same step that
// is invisible on the rainbow reads as bands there. A finer step keeps it smooth.
const RUN_STEP = 3;
// The straight run fades to paper white. The fade finishes near the tip and
// the last short stretch stays white, so the stroke has no edge on the page.
const RUN_LIFT = 1;
const RUN_WHITE = 0.93;
// How far the line next to the star darkens toward black, and how long that
// takes on screen. The pieces for that stretch are cut fine, same as the run.
const NEAR_SHADE = 0.42;
const NEAR_PX = 60;
const NEAR_UNITS = 240;
// How the dart turns into paper once the colour arrives. `tone` is how far the
// last hue mixes into white; `keep` is how much of that chroma survives, so the
// planes stay a pale sheet rather than a painted facet. Wings are barely off
// the page, the outer underside of the fold is darker, the inner crease darker
// still. The outline thins into a soft crease over PAPER_MS. The turn starts
// PAPER_EARLY before the colour reaches the nose, and the dart stays put until
// that turn is finished, then it flies.
const PAPER_MS = 240;
const PAPER_EARLY = 300;
const PAPER_TONE = { wing: 0.1, keel: 0.26, crease: 0.48, edge: 0.64 };
const PAPER_KEEP = { wing: 0.72, keel: 0.55, crease: 0.4, edge: 0.34 };
const INK_RGB = [0x24, 0x22, 0x1f];
const PAPER_RGB = [255, 255, 255];
export const WASH_STOPS = [
    [0, 0xe73424],
    [0.052, 0xe74a26],
    [0.099, 0xe9692c],
    [0.12, 0xe97431],
    [0.179, 0xee9737],
    [0.237, 0xf1b43e],
    [0.286, 0xfae64d],
    [0.351, 0xe4ef4e],
    [0.417, 0xa6e648],
    [0.475, 0x86e045],
    [0.539, 0x73d65c],
    [0.601, 0x68cd88],
    [0.665, 0x5cbee4],
    [0.745, 0x489af6],
    [0.839, 0x265cf3],
    [0.912, 0x3538f4],
    [0.976, 0x6d27f5],
    [1, 0x7a27f5],
];
// The tuning page replaces this. The site keeps the stops above.
let washStops = WASH_STOPS;

function washChannel(hex) {
    return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function washHex(r, g, b) {
    const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
    return "#" + h(r) + h(g) + h(b);
}

function paperTone(tint, kind) {
    const tone = PAPER_TONE[kind] || PAPER_TONE.wing;
    const keep = PAPER_KEEP[kind] || PAPER_KEEP.wing;
    const raw0 = 255 + (tint[0] - 255) * tone;
    const raw1 = 255 + (tint[1] - 255) * tone;
    const raw2 = 255 + (tint[2] - 255) * tone;
    const y = raw0 * 0.3 + raw1 * 0.59 + raw2 * 0.11;
    return [y + (raw0 - y) * keep, y + (raw1 - y) * keep, y + (raw2 - y) * keep];
}

function mixRGB(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function washInk(rgb, ink) {
    if (ink >= 0.999) return washHex(rgb[0], rgb[1], rgb[2]);
    return washHex(
        0x24 + (rgb[0] - 0x24) * ink,
        0x22 + (rgb[1] - 0x22) * ink,
        0x1f + (rgb[2] - 0x1f) * ink
    );
}

function gradientRGB(t) {
    const stops = washStops;
    if (t <= stops[0][0]) return washChannel(stops[0][1]);
    const last = stops[stops.length - 1];
    if (t >= last[0]) return washChannel(last[1]);
    let i = 1;
    while (stops[i][0] < t) i += 1;
    const a = stops[i - 1];
    const b = stops[i];
    const span = b[0] - a[0];
    const u = span <= 1e-6 ? 0 : (t - a[0]) / span;
    const ca = washChannel(a[1]);
    const cb = washChannel(b[1]);
    return [
        ca[0] + (cb[0] - ca[0]) * u,
        ca[1] + (cb[1] - ca[1]) * u,
        ca[2] + (cb[2] - ca[2]) * u,
    ];
}

function lerp3(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function splitCubic(p0, p1, p2, p3, t) {
    const q0 = lerp3(p0, p1, t);
    const q1 = lerp3(p1, p2, t);
    const q2 = lerp3(p2, p3, t);
    const r0 = lerp3(q0, q1, t);
    const r1 = lerp3(q1, q2, t);
    const s = lerp3(r0, r1, t);
    return [
        [p0, q0, r0, s],
        [s, r1, q2, p3],
    ];
}

// The portion of the cubic between u0 and u1, both in 0..1.
function sliceCubic(p0, p1, p2, p3, u0, u1) {
    let a = p0;
    let b = p1;
    let c = p2;
    let d = p3;
    let end = u1;
    if (u0 > 0) {
        const right = splitCubic(a, b, c, d, u0)[1];
        a = right[0];
        b = right[1];
        c = right[2];
        d = right[3];
        end = u0 >= 1 ? 0 : (u1 - u0) / (1 - u0);
    }
    if (end < 1) return splitCubic(a, b, c, d, Math.max(0, end))[0];
    return [a, b, c, d];
}

function cubicLength3(p0, p1, p2, p3) {
    let len = 0;
    let prev = p0;
    for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const u = 1 - t;
        const uu = u * u;
        const tt = t * t;
        const c0 = uu * u;
        const c1 = 3 * uu * t;
        const c2 = 3 * u * tt;
        const c3 = tt * t;
        const p = [
            c0 * p0[0] + c1 * p1[0] + c2 * p2[0] + c3 * p3[0],
            c0 * p0[1] + c1 * p1[1] + c2 * p2[1] + c3 * p3[1],
            c0 * p0[2] + c1 * p1[2] + c2 * p2[2] + c3 * p3[2],
        ];
        len += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
        prev = p;
    }
    return len;
}

function cubicLengthXY(p0, p1, p2, p3) {
    let len = 0;
    let prevX = p0[0];
    let prevY = p0[1];
    for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const u = 1 - t;
        const uu = u * u;
        const tt = t * t;
        const c0 = uu * u;
        const c1 = 3 * uu * t;
        const c2 = 3 * u * tt;
        const c3 = tt * t;
        const x = c0 * p0[0] + c1 * p1[0] + c2 * p2[0] + c3 * p3[0];
        const y = c0 * p0[1] + c1 * p1[1] + c2 * p2[1] + c3 * p3[1];
        len += Math.hypot(x - prevX, y - prevY);
        prevX = x;
        prevY = y;
    }
    return len;
}

// Darkest on the star, back to the gradient colour NEAR_PX screen pixels along.
function shadeNear(rgb, xy, scale) {
    const px = xy * scale;
    if (px >= NEAR_PX) return rgb;
    const u = px / NEAR_PX;
    const s = u * u * (3 - 2 * u);
    const mix = (1 - s) * NEAR_SHADE;
    return [rgb[0] * (1 - mix), rgb[1] * (1 - mix), rgb[2] * (1 - mix)];
}

function lightenRun(rgb, t, from) {
    if (!(from < 1) || t <= from) return rgb;
    const u = (t - from) / (1 - from);
    const s = Math.min(1, u / RUN_WHITE);
    const e = s * s * (3 - 2 * s);
    const mix = e * RUN_LIFT;
    return [
        rgb[0] + (255 - rgb[0]) * mix,
        rgb[1] + (255 - rgb[1]) * mix,
        rgb[2] + (255 - rgb[2]) * mix,
    ];
}

function buildWashPieces(line) {
    const { start, cubics, n } = line;
    const spans = [];
    let total = 0;
    let p0 = start;
    for (let k = 0; k < n; k++) {
        const i = k * 9;
        const p1 = [cubics[i], cubics[i + 1], cubics[i + 2]];
        const p2 = [cubics[i + 3], cubics[i + 4], cubics[i + 5]];
        const p3 = [cubics[i + 6], cubics[i + 7], cubics[i + 8]];
        const len = cubicLength3(p0, p1, p2, p3);
        spans.push({ p0, p1, p2, p3, len, xy: cubicLengthXY(p0, p1, p2, p3), k });
        total += len;
        p0 = p3;
    }
    const pieces = [];
    let acc = 0;
    const whole = total || 1;
    let runoutAt = 1;
    for (const span of spans) {
        if (span.k === line.runoutCubic) {
            runoutAt = (acc + span.len * (line.runoutU || 0)) / whole;
        }
        acc += span.len;
    }
    let xyAcc = 0;
    function addPieces(span, u0, u1, step) {
        const len = span.len * (u1 - u0);
        const parts = Math.max(1, Math.round(len / step) || 1);
        for (let s = 0; s < parts; s++) {
            const a = u0 + ((u1 - u0) * s) / parts;
            const b = u0 + ((u1 - u0) * (s + 1)) / parts;
            const pts = sliceCubic(span.p0, span.p1, span.p2, span.p3, a, b);
            const t0 = (acc + span.len * a) / whole;
            const t1 = (acc + span.len * b) / whole;
            const rgb = lightenRun(gradientRGB((t0 + t1) / 2), (t0 + t1) / 2, runoutAt);
            const xy = xyAcc + span.xy * ((a + b) / 2);
            pieces.push({ pts, t0, t1, xy, rgb, hex: washHex(rgb[0], rgb[1], rgb[2]), d: "" });
        }
    }
    function stepFor(tMid, xyMid) {
        if (runoutAt < 1 && tMid >= runoutAt) return RUN_STEP;
        if (xyMid < NEAR_UNITS) return RUN_STEP;
        return WASH_STEP;
    }
    acc = 0;
    for (const span of spans) {
        const cuts = [0, 1];
        if (runoutAt < 1) {
            const tStart = acc / whole;
            const tEnd = (acc + span.len) / whole;
            if (tStart < runoutAt && runoutAt < tEnd) cuts.push((runoutAt - tStart) / (tEnd - tStart));
        }
        if (span.xy > 1e-6 && xyAcc < NEAR_UNITS && xyAcc + span.xy > NEAR_UNITS) {
            cuts.push((NEAR_UNITS - xyAcc) / span.xy);
        }
        cuts.sort((a, b) => a - b);
        for (let c = 0; c < cuts.length - 1; c++) {
            const u0 = cuts[c];
            const u1 = cuts[c + 1];
            if (u1 - u0 < 1e-6) continue;
            const mid = (u0 + u1) / 2;
            addPieces(span, u0, u1, stepFor((acc + span.len * mid) / whole, xyAcc + span.xy * mid));
        }
        acc += span.len;
        xyAcc += span.xy;
    }
    return pieces;
}

function viewMatrix(ax, ay) {
    const ca = Math.cos(ax);
    const sa = Math.sin(ax);
    const cb = Math.cos(ay);
    const sb = Math.sin(ay);
    return {
        xx: cb,
        xz: sb,
        yx: -sa * sb,
        yy: -ca,
        yz: sa * cb,
    };
}

function curveD(m, pts) {
    const xy = (p) => {
        const x = m.xx * p[0] + m.xz * p[2];
        const y = m.yx * p[0] + m.yy * p[1] + m.yz * p[2];
        return round(x) + " " + round(y);
    };
    return "M" + xy(pts[0]) + "C" + xy(pts[1]) + " " + xy(pts[2]) + " " + xy(pts[3]);
}

// The rest pose, as a standalone SVG: the page can paint this with the HTML, so
// the drawing does not wait for the module. Same viewBox aspect as the old flat
// picture, so the live scene can take its place without a jump.
export function renderFrontSVG(variantName = "desktop", padX = 1, padY = 1) {
    const prevW = W;
    applyVariant(variantName);
    const shape = buildShape();
    const drawn = scenePaths(shape, 0, 0);
    const sw = lineWidth();
    const vw = W * padX;
    const vh = H * padY;
    const cls = variantName === "mobile" ? "hero-scene hero-scene-mobile" : "hero-scene hero-scene-desktop";
    const faces = drawn.faces
        .map((face) => `  <path class="hero-face" fill="${PAPER}" ${strokeAttrs(sw)} d="${face.d}"/>`)
        .join("\n");
    const svg = `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="${-vw / 2} ${-vh / 2} ${vw} ${vh}" fill="none" aria-hidden="true" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
  <path class="hero-line" fill="none" ${strokeAttrs(sw)} d="${drawn.line}"/>
  <path class="hero-star" fill="${INK}" fill-rule="nonzero" d="${drawn.star}"/>
  <circle class="hero-core" fill="${INK}" cx="${drawn.core.cx}" cy="${drawn.core.cy}" r="${drawn.core.r}"/>
${faces}
</svg>
`;
    if (prevW !== W) applyVariant(prevW > 800 ? "desktop" : "mobile");
    return svg;
}

// One page, one scene: the shape is shared module state, the bits below belong to
// the element it is drawn into.
export function mountHero({
    mount,
    orbit = false,
    overlaySrc = null,
    padX = 1.12,
    padY = 1.12,
    variant = "desktop",
} = {}) {
    applyVariant(variant);
    let shape = buildShape();

    // The page ships both rest poses in the HTML; pick the one for this width and
    // leave it as it is until the scene actually turns, so Safari does not repaint
    // the drawing the moment the script wakes up.
    const want = variant === "mobile" ? "hero-scene-mobile" : "hero-scene-desktop";
    let svg = mount.querySelector("svg." + want) || mount.querySelector("svg.hero-scene");
    const owned = !svg;
    if (!svg) {
        svg = svgEl("svg", {
            class: "hero-scene",
            xmlns: NS,
            width: "100%",
            height: "100%",
            preserveAspectRatio: "xMidYMid meet",
        });
    }
    for (const node of [...mount.querySelectorAll("svg.hero-scene")]) {
        if (node !== svg) node.remove();
    }
    svg.setAttribute("class", "hero-scene");
    let zoom = 1;
    function frame() {
        const w = (W * padX) / zoom;
        const h = (H * padY) / zoom;
        const vb = `${-w / 2} ${-h / 2} ${w} ${h}`;
        if (svg.getAttribute("viewBox") !== vb) svg.setAttribute("viewBox", vb);
    }
    frame();

    // Painter's order, back to front: the line, the star over the centre of its
    // coil, then the dart, whose white faces hide the run-out behind it.
    const stroke = {
        fill: "none",
        stroke: INK,
        "stroke-width": lineWidth(),
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
    };
    const linePath = svg.querySelector(".hero-line") || svgEl("path", { class: "hero-line", ...stroke });
    const starPath = svg.querySelector(".hero-star") || svgEl("path", { class: "hero-star", fill: INK, "fill-rule": "nonzero" });
    const starCore =
        svg.querySelector(".hero-core") || svgEl("circle", { class: "hero-core", fill: INK, r: shape.star.coreR });
    const starGroup = svgEl("g", { class: "hero-star-wrap" });
    starGroup.append(starPath, starCore);
    let facePaths = [...svg.querySelectorAll(".hero-face")];
    while (facePaths.length < shape.faces.length) {
        facePaths.push(svgEl("path", { class: "hero-face", ...stroke, fill: PAPER }));
    }
    facePaths = facePaths.slice(0, shape.faces.length);
    const dart = svgEl("g", { class: "hero-dart" });
    for (const face of facePaths) dart.append(face);
    svg.style.overflow = "visible";
    if (owned) {
        svg.append(linePath, starGroup, dart);
        mount.append(svg);
    } else {
        svg.append(starGroup, dart);
    }

    // Panel only: the source drawing laid over the front view, to check the match.
    let overlayHref = overlaySrc;
    const overlay = overlaySrc
        ? svgEl("image", { href: overlayHref, x: -W / 2, y: -H / 2, width: W, height: H })
        : null;
    if (overlay) svg.append(overlay);

    function placeOverlay() {
        if (!overlay) return;
        overlay.setAttribute("href", overlayHref);
        overlay.setAttribute("x", String(-W / 2));
        overlay.setAttribute("y", String(-H / 2));
        overlay.setAttribute("width", String(W));
        overlay.setAttribute("height", String(H));
    }

    function setVariant(name) {
        const changed = applyVariant(name);
        if (overlay && /source(-mobile)?\.svg$/.test(overlayHref || "")) {
            overlayHref = name === "mobile" ? "source-mobile.svg" : "source.svg";
        }
        placeOverlay();
        if (changed) {
            frame();
            rebuild();
            paint();
        }
    }

    // How far the scene is turned: the tilt that follows the cursor, plus whatever
    // the panel has dragged it by.
    const rot = { x: 0, y: 0 };
    const spin = { x: 0, y: 0 };
    let dirty = true;

    // Colour along the stroke. `reveal` is how far the colour has travelled, 0 at
    // the star and 1 at the dart. `ink` is 1 while the cursor is over the drawing
    // and falls to 0 after it leaves, so every coloured stretch fades to ink
    // together. Desktop only: the page turns it off on the narrow layout.
    let lineColor = false;
    let hover = false;
    let reveal = 0;
    let ink = 0;
    let inkFrom = 0;
    let inkTo = 0;
    let inkStart = 0;
    let revealMs = WASH_REVEAL_MS;
    let fadeMs = WASH_FADE_MS;
    // Wall clock, so a dropped frame does not stretch the two seconds.
    let revealBase = 0;
    let revealAt = 0;
    let washGroup = null;
    let washPaths = [];
    let washPieces = null;
    let washShape = null;
    let washStamp = 0;
    let washSeen = -1;
    let washAx = NaN;
    let washAy = NaN;

    function restoreMarks() {
        if (starPath.getAttribute("fill") !== INK) starPath.setAttribute("fill", INK);
        if (starCore.getAttribute("fill") !== INK) starCore.setAttribute("fill", INK);
        const sw = String(lineWidth());
        for (const face of facePaths) {
            if (face.getAttribute("stroke") !== INK) face.setAttribute("stroke", INK);
            if (face.getAttribute("fill") !== PAPER) face.setAttribute("fill", PAPER);
            if (face.getAttribute("stroke-width") !== sw) face.setAttribute("stroke-width", sw);
        }
    }

    function dropWash() {
        if (washGroup) washGroup.remove();
        washGroup = null;
        washPaths = [];
        restoreMarks();
    }

    function ensureWash() {
        if (washGroup) return;
        washGroup = svgEl("g", { class: "hero-wash" });
        linePath.insertAdjacentElement("afterend", washGroup);
    }

    function washNode(i) {
        while (washPaths.length <= i) {
            const node = svgEl("path", {
                fill: "none",
                stroke: INK,
                "stroke-width": lineWidth(),
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
            });
            washGroup.append(node);
            washPaths.push(node);
        }
        return washPaths[i];
    }

    function syncWashPieces() {
        if (washShape === shape && washSeen === washStamp && washPieces) return;
        washShape = shape;
        washSeen = washStamp;
        washPieces = buildWashPieces(shape.line);
        washAx = NaN;
    }

    function edgeColor(end) {
        const stop = end ? washStops[washStops.length - 1] : washStops[0];
        return washChannel(stop[1]);
    }

    function paintMarks() {
        const starFill = washInk(edgeColor(false), ink);
        if (starPath.getAttribute("fill") !== starFill) starPath.setAttribute("fill", starFill);
        if (starCore.getAttribute("fill") !== starFill) starCore.setAttribute("fill", starFill);
        // The dart stays the line drawing until the run arrives, then each face
        // eases into its paper tone. The stroke thins with that, so the outline
        // becomes the crease instead of a coloured icon.
        const p = paper;
        const tint = edgeColor(true);
        const sw = String(Math.round(lineWidth() * (1 - 0.72 * p) * 100) / 100);
        for (const face of facePaths) {
            const kind = face.getAttribute("data-kind") || "wing";
            const fillRGB = mixRGB(PAPER_RGB, paperTone(tint, kind), p);
            const fill = washHex(fillRGB[0], fillRGB[1], fillRGB[2]);
            // A step darker than the face, so the crease reads and the outline
            // stays paper instead of turning back into ink.
            const edgeKind = kind === "crease" ? "edge" : kind === "keel" ? "crease" : "keel";
            const edge = mixRGB(INK_RGB, paperTone(tint, edgeKind), p);
            const stroke = washHex(edge[0], edge[1], edge[2]);
            if (face.getAttribute("fill") !== fill) face.setAttribute("fill", fill);
            if (face.getAttribute("stroke") !== stroke) face.setAttribute("stroke", stroke);
            if (face.getAttribute("stroke-width") !== sw) face.setAttribute("stroke-width", sw);
        }
    }

    function paintWash() {
        if (!lineColor || ink <= 0.001 || (!hover && reveal <= 0)) {
            dropWash();
            return;
        }
        // The star takes the first colour as soon as the cursor is over the
        // drawing. The dart turns to paper just before the run arrives, and
        // only leaves once that turn is finished.
        paintMarks();
        if (reveal <= 0) {
            if (washGroup) {
                washGroup.remove();
                washGroup = null;
                washPaths = [];
            }
            return;
        }
        syncWashPieces();
        const ax = rot.x + spin.x;
        const ay = rot.y + spin.y;
        if (ax !== washAx || ay !== washAy) {
            washAx = ax;
            washAy = ay;
            const m = viewMatrix(ax, ay);
            for (const piece of washPieces) piece.d = curveD(m, piece.pts);
        }
        ensureWash();
        const sw = String(lineWidth() * (1 + (WASH_WIDTH - 1) * ink));
        const ctm = svg.getScreenCTM();
        const pxScale = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
        let shown = 0;
        for (let i = 0; i < washPieces.length; i++) {
            const piece = washPieces[i];
            if (piece.t0 >= reveal) break;
            const node = washNode(shown);
            shown += 1;
            const span = piece.t1 - piece.t0;
            const u = span <= 1e-8 || piece.t1 <= reveal ? 1 : (reveal - piece.t0) / span;
            let d = piece.d;
            if (u < 1) {
                d = curveD(
                    viewMatrix(ax, ay),
                    sliceCubic(piece.pts[0], piece.pts[1], piece.pts[2], piece.pts[3], 0, u)
                );
            }
            if (node.getAttribute("d") !== d) node.setAttribute("d", d);
            const stroke = washInk(shadeNear(piece.rgb, piece.xy, pxScale), ink);
            if (node.getAttribute("stroke") !== stroke) node.setAttribute("stroke", stroke);
            if (node.getAttribute("stroke-width") !== sw) node.setAttribute("stroke-width", sw);
        }
        while (washPaths.length > shown) washPaths.pop().remove();
    }

    function stepWash(now) {
        if (!lineColor) return false;
        let changed = false;
        if (hover && reveal < 1) {
            const next = Math.min(1, revealBase + Math.max(0, now - revealAt) / revealMs);
            if (next !== reveal) {
                reveal = next;
                changed = true;
            }
        }
        if (ink !== inkTo) {
            const u = Math.max(0, Math.min(1, (now - inkStart) / fadeMs));
            const eased = u * u * (3 - 2 * u);
            const next = u >= 1 ? inkTo : inkFrom + (inkTo - inkFrom) * eased;
            if (next !== ink) {
                ink = next;
                changed = true;
            }
            if (u >= 1 && !hover && reveal !== 0) {
                reveal = 0;
                changed = true;
            }
        }
        if (stepPaper(now)) changed = true;
        return changed;
    }

    // 0 is the black-and-white dart, 1 is the paper one. The turn begins
    // PAPER_EARLY before the line arrives, and eases back when the cursor leaves.
    let paper = 0;
    let paperFrom = 0;
    let paperTo = 0;
    let paperAt = 0;
    function stepPaper(now) {
        const gate = 1 - Math.min(0.5, PAPER_EARLY / Math.max(1, revealMs));
        const aim = hover && reveal >= gate ? 1 : 0;
        if (aim !== paperTo) {
            paperFrom = paper;
            paperTo = aim;
            paperAt = now;
        }
        if (paper === paperTo) return false;
        const dur = paperTo > paperFrom ? PAPER_MS : fadeMs;
        const u = Math.max(0, Math.min(1, (now - paperAt) / dur));
        const s = u * u * (3 - 2 * u);
        const next = u >= 1 ? paperTo : paperFrom + (paperTo - paperFrom) * s;
        if (next === paper) return false;
        paper = next;
        return true;
    }

    // Either layout. Turning it off drops any colour immediately: the narrow
    // drawing is a different shape, so the old wash must not be painted onto it.
    function useLineColor(on) {
        lineColor = !!on;
        if (lineColor) return;
        hover = false;
        reveal = 0;
        ink = 0;
        inkTo = 0;
        inkFrom = 0;
        paper = 0;
        paperFrom = 0;
        paperTo = 0;
        parkDart();
        dropWash();
    }

    function setLineTiming(nextReveal, nextFade) {
        if (nextReveal > 0) revealMs = nextReveal;
        if (nextFade > 0) fadeMs = nextFade;
    }

    // Stops are { at: 0..1, color: "#rrggbb" }. The tuning page uses three:
    // the star, a point along the run, and the dart.
    function setLineGradient(stops) {
        const next = [];
        for (const stop of stops) {
            const at = Math.max(0, Math.min(1, Number(stop.at)));
            const color = String(stop.color).replace("#", "");
            const hex = parseInt(color, 16);
            if (!Number.isFinite(at) || !Number.isFinite(hex)) continue;
            next.push([at, hex]);
        }
        next.sort((a, b) => a[0] - b[0]);
        if (next.length < 2) return;
        washStops = next;
        washStamp += 1;
        if (lineColor && ink > 0.001 && (hover || reveal > 0)) paintWash();
    }

    // The whole run, already coloured. Used by the tuning page.
    function fillLineColor() {
        if (!lineColor) return;
        hover = false;
        reveal = 1;
        revealBase = 1;
        ink = 1;
        inkFrom = 1;
        inkTo = 1;
        paintWash();
    }

    // Colour travels from the star to the dart again, then stays.
    function playLineColor() {
        if (!lineColor) return;
        hover = true;
        reveal = 0;
        revealBase = 0;
        revealAt = performance.now();
        ink = 1;
        inkFrom = 1;
        inkTo = 1;
        paintWash();
    }

    // `on` stays true while the cursor rests over the drawing, including after it
    // has stopped moving. A fresh hover paints at full strength; leaving fades the
    // whole run back, and coming back before that fade finishes continues it.
    function setLineHover(on) {
        if (!lineColor) return;
        on = !!on;
        if (on === hover) return;
        hover = on;
        if (on) {
            revealBase = reveal;
            revealAt = performance.now();
        }
        if (on && ink <= 0.001) {
            ink = 1;
            inkFrom = 1;
            inkTo = 1;
            return;
        }
        if (!on && reveal <= 0) {
            ink = 0;
            inkFrom = 0;
            inkTo = 0;
            return;
        }
        inkFrom = ink;
        inkTo = on ? 1 : 0;
        inkStart = performance.now();
    }

    function paint() {
        const drawn = scenePaths(shape, rot.x + spin.x, rot.y + spin.y, starAngle);
        linePath.setAttribute("d", drawn.line);
        starPath.setAttribute("d", drawn.star);
        starCore.setAttribute("cx", drawn.core.cx);
        starCore.setAttribute("cy", drawn.core.cy);
        // While the dart is flying its picture stays as it was at takeoff, so the
        // tilt easing under it cannot rock the flight.
        if (!launched) {
            drawn.faces.forEach((face, i) => {
                const node = facePaths[i];
                node.setAttribute("d", face.d);
                if (node.getAttribute("data-kind") !== face.kind) node.setAttribute("data-kind", face.kind);
            });
        }
        paintWash();
    }

    function rebuild() {
        shape = buildShape();
        linePath.setAttribute("stroke-width", lineWidth());
        for (const face of facePaths) face.setAttribute("stroke-width", lineWidth());
        starCore.setAttribute("r", shape.star.coreR);
        updateOverlay();
        dirty = true;
    }

    function updateOverlay() {
        if (!overlay) return;
        overlay.setAttribute("opacity", params.overlay ? params.overlayOp : 0);
    }
    updateOverlay();

    // Where the scene is asked to look, in -1..1 across the tracked area.
    const pointer = { x: 0, y: 0 };
    // Coming home after the cursor left is a slower move than following it.
    let homing = false;
    function setPointer(x, y, home) {
        pointer.x = Math.max(-1, Math.min(1, x));
        pointer.y = Math.max(-1, Math.min(1, y));
        if (home !== undefined) homing = !!home;
        else homing = false;
    }

    // The scene lets go of the cursor and drifts back to the front view.
    function release() {
        setPointer(0, 0, true);
    }

    // Current view in the same -1..1 units setPointer takes, so whoever drives the
    // scene can pick the tilt up where it stands instead of jumping to a new target.
    function tilt() {
        const max = (params.follow * Math.PI) / 180;
        if (!max) return { x: 0, y: 0 };
        return { x: rot.y / max, y: rot.x / max };
    }

    let dragging = false;
    function onDown(e) {
        if (!orbit) return;
        dragging = true;
        svg.setPointerCapture(e.pointerId);
    }
    function onDrag(e) {
        if (!dragging) return;
        spin.y += e.movementX * 0.006;
        spin.x += e.movementY * 0.006;
        dirty = true;
    }
    function onUp() {
        dragging = false;
    }
    function onWheel(e) {
        if (!orbit) return;
        e.preventDefault();
        zoom = Math.min(6, Math.max(0.4, zoom * Math.exp(-e.deltaY * 0.0015)));
        frame();
    }
    if (orbit) {
        svg.addEventListener("pointerdown", onDown);
        svg.addEventListener("pointermove", onDrag);
        svg.addEventListener("pointerup", onUp);
        svg.addEventListener("wheel", onWheel, { passive: false });
    }

    // Once the colour reaches the dart, it leaves along its nose, right and up,
    // until the whole dart is past the screen. The heading is taken once, at
    // takeoff, with a fifth less rise than the nose so it does not climb as
    // steeply. It is already moving, then keeps gaining speed. On leave it sits
    // hidden in its seat until the line is black again, then fades in. The star
    // grows as the cursor arrives. Two thirds of its turn happen with that
    // growth; the last third slows down and finishes with the line, back on
    // the drawing.
    const FLIGHT_V0 = 320;
    const FLIGHT_ACCEL = 300;
    const FLIGHT_LIFT = 0.8;
    const APPEAR_MS = 400;
    const STAR_GROW = 1.5;
    const STAR_MS = 500;
    const STAR_FAST = 2 / 3;
    let launchAt = 0;
    let launched = false;
    let flown = false;
    let flightPx = 0;
    let flightUx = 1;
    let flightUy = 0;
    let appearAt = 0;
    let starScale = 1;
    let starFrom = 1;
    let starTo = 1;
    let starAt = 0;
    let starAngle = 0;
    let turnFrom = 0;
    let turnTo = 0;
    let starAim = "out";
    let starBusy = false;

    function parkDart() {
        launched = false;
        flown = false;
        launchAt = 0;
        flightPx = 0;
        appearAt = 0;
        starScale = 1;
        starFrom = 1;
        starTo = 1;
        starAngle = 0;
        turnFrom = 0;
        turnTo = 0;
        starAim = "out";
        starBusy = false;
        dart.removeAttribute("transform");
        dart.removeAttribute("visibility");
        dart.removeAttribute("opacity");
        starGroup.removeAttribute("transform");
    }

    function projectPoint(m, p) {
        return [m.xx * p[0] + m.xz * p[2], m.yx * p[0] + m.yy * p[1] + m.yz * p[2]];
    }

    function captureFlightDir() {
        const flight = shape.flight;
        if (!flight) return;
        const m = viewMatrix(rot.x + spin.x, rot.y + spin.y);
        const nose = projectPoint(m, flight.nose);
        const ahead = projectPoint(m, [
            flight.nose[0] + flight.dir[0],
            flight.nose[1] + flight.dir[1],
            flight.nose[2] + flight.dir[2],
        ]);
        const ctm = svg.getScreenCTM();
        if (!ctm) return;
        const px = (ahead[0] - nose[0]) * ctm.a + (ahead[1] - nose[1]) * ctm.c;
        const py = (ahead[0] - nose[0]) * ctm.b + (ahead[1] - nose[1]) * ctm.d;
        // Twenty percent less rise than the nose points, then back to a unit heading.
        const uy = py < 0 ? py * FLIGHT_LIFT : py;
        const ulen = Math.hypot(px, uy) || 1;
        flightUx = px / ulen;
        flightUy = uy / ulen;
    }

    function placeDart(px) {
        const ctm = svg.getScreenCTM();
        if (!ctm) return false;
        const det = ctm.a * ctm.d - ctm.b * ctm.c;
        if (!det) return false;
        // A fixed screen heading, turned back into the svg's own units, so the
        // dart travels in a straight line even while the scene eases.
        const ox = flightUx * px;
        const oy = flightUy * px;
        const ux = (ox * ctm.d - oy * ctm.c) / det;
        const uy = (oy * ctm.a - ox * ctm.b) / det;
        const transform = "translate(" + round(ux) + " " + round(uy) + ")";
        if (dart.getAttribute("transform") !== transform) dart.setAttribute("transform", transform);
        const box = dart.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) return false;
        const pad = 12;
        return (
            box.right < -pad ||
            box.left > window.innerWidth + pad ||
            box.bottom < -pad ||
            box.top > window.innerHeight + pad
        );
    }

    function flightDistance(now) {
        const t = Math.max(0, (now - launchAt) / 1000);
        return FLIGHT_V0 * t + 0.5 * FLIGHT_ACCEL * t * t;
    }

    function fadeIn(now) {
        const elapsed = now - appearAt;
        // The line spends fadeMs coming back to black. The dart stays hidden
        // through that, then fades in on the right.
        if (elapsed < fadeMs) {
            if (dart.getAttribute("opacity") !== "0") dart.setAttribute("opacity", "0");
            return;
        }
        const u = Math.min(1, (elapsed - fadeMs) / APPEAR_MS);
        const s = u * u * (3 - 2 * u);
        if (s >= 1) {
            appearAt = 0;
            dart.removeAttribute("opacity");
            return;
        }
        const opacity = s.toFixed(3);
        if (dart.getAttribute("opacity") !== opacity) dart.setAttribute("opacity", opacity);
    }

    function placeStar() {
        if (starScale <= 1.001) {
            if (starGroup.hasAttribute("transform")) starGroup.removeAttribute("transform");
            return;
        }
        const x = Number(starCore.getAttribute("cx")) || 0;
        const y = Number(starCore.getAttribute("cy")) || 0;
        const transform =
            "translate(" + x + " " + y + ") scale(" + starScale.toFixed(4) + ") translate(" + -x + " " + -y + ")";
        if (starGroup.getAttribute("transform") !== transform) starGroup.setAttribute("transform", transform);
    }

    function stepStar(now) {
        if (!lineColor || typeof now !== "number") return false;
        const aim = hover ? "in" : "out";
        if (aim !== starAim) {
            const tau = Math.PI * 2;
            let from = starAngle / tau;
            from -= Math.floor(from);
            if (from > 0.999) from = 0;
            starFrom = starScale;
            starTo = hover ? STAR_GROW : 1;
            turnFrom = from;
            // Leaving settles to the drawing, forward if that is the short way.
            turnTo = hover ? from + 1 : from > 0.5 ? 1 : 0;
            starAt = now;
            starAim = aim;
            starBusy = true;
        }
        if (!starBusy) return false;
        const tau = Math.PI * 2;
        const elapsed = Math.max(0, now - starAt);
        if (!hover) {
            const u = Math.min(1, elapsed / STAR_MS);
            const s = u * u * (3 - 2 * u);
            starScale = u >= 1 ? starTo : starFrom + (starTo - starFrom) * s;
            const turns = u >= 1 ? turnTo : turnFrom + (turnTo - turnFrom) * s;
            const wrapped = turns - Math.floor(turns);
            starAngle = wrapped < 0.001 || wrapped > 0.999 ? 0 : wrapped * tau;
            if (u >= 1) starBusy = false;
            return true;
        }
        const growU = Math.min(1, elapsed / STAR_MS);
        const growS = growU * growU * (3 - 2 * growU);
        starScale = growU >= 1 ? starTo : starFrom + (starTo - starFrom) * growS;
        // The rest of the line's run. The last third of the turn eases out across it.
        const slow = Math.max(1, revealMs - STAR_MS);
        let turned;
        if (elapsed <= STAR_MS) {
            turned = STAR_FAST * (elapsed / STAR_MS);
        } else {
            const u = Math.min(1, (elapsed - STAR_MS) / slow);
            const ease = 1 - (1 - u) * (1 - u) * (1 - u);
            turned = STAR_FAST + (1 - STAR_FAST) * ease;
        }
        const turns = turnFrom + turned;
        if (elapsed >= STAR_MS + slow) {
            const wrapped = turns - Math.floor(turns);
            starAngle = wrapped < 0.001 || wrapped > 0.999 ? 0 : wrapped * tau;
            starScale = starTo;
            starBusy = false;
            return true;
        }
        starAngle = turns * tau;
        return true;
    }

    function stepFlight(now) {
        if (!lineColor || typeof now !== "number") return false;
        if (launched && !hover) {
            launched = false;
            flown = false;
            flightPx = 0;
            dart.removeAttribute("transform");
            dart.removeAttribute("visibility");
            dart.setAttribute("opacity", "0");
            appearAt = now;
        }
        if (hover && appearAt) {
            appearAt = 0;
            dart.removeAttribute("opacity");
        }
        if (appearAt) {
            fadeIn(now);
            return true;
        }
        if (!launched && hover && ink > 0.98 && paper >= 0.999) {
            launched = true;
            flown = false;
            launchAt = now;
            captureFlightDir();
        }
        if (!launched || flown) return false;
        flightPx = flightDistance(now);
        if (placeDart(flightPx)) {
            flown = true;
            dart.setAttribute("visibility", "hidden");
        }
        return true;
    }

    let job = 0;
    function tick(now) {
        job = requestAnimationFrame(tick);
        const max = (params.follow * Math.PI) / 180;
        let moving = false;
        if (params.followOn && !dragging) {
            const tx = pointer.y * max;
            const ty = pointer.x * max;
            const k = homing ? params.easeBack : params.ease;
            moving = Math.abs(tx - rot.x) > 1e-4 || Math.abs(ty - rot.y) > 1e-4;
            rot.x += (tx - rot.x) * k;
            rot.y += (ty - rot.y) * k;
        }
        if (params.autoSpin && !dragging) {
            spin.y += 0.008;
            moving = true;
        }
        const coloring = stepWash(now);
        const flying = stepFlight(now);
        const starring = stepStar(now);
        // A hero that is standing still costs nothing: only draw when something moved.
        if (!moving && !dirty && !coloring && !flying && !starring) return;
        const drawScene = moving || dirty;
        dirty = false;
        if (drawScene || starring) paint();
        else if (coloring) paintWash();
        if (starring || starScale !== 1) placeStar();
    }
    if (!linePath.getAttribute("d")) paint();
    else dirty = false;
    tick();

    function front() {
        rot.x = 0;
        rot.y = 0;
        spin.x = 0;
        spin.y = 0;
        zoom = 1;
        frame();
        setPointer(0, 0);
        dirty = true;
    }

    function dispose() {
        cancelAnimationFrame(job);
        if (orbit) {
            svg.removeEventListener("pointerdown", onDown);
            svg.removeEventListener("pointermove", onDrag);
            svg.removeEventListener("pointerup", onUp);
            svg.removeEventListener("wheel", onWheel);
        }
        lineColor = false;
        hover = false;
        reveal = 0;
        ink = 0;
        parkDart();
        dropWash();
        if (owned) svg.remove();
        else {
            rot.x = 0;
            rot.y = 0;
            spin.x = 0;
            spin.y = 0;
            zoom = 1;
            frame();
            setPointer(0, 0);
            paint();
        }
    }

    return {
        params,
        rebuild,
        updateOverlay,
        setPointer,
        setVariant,
        release,
        tilt,
        front,
        dispose,
        useLineColor,
        setLineTiming,
        setLineHover,
        setLineGradient,
        fillLineColor,
        playLineColor,
    };
}
