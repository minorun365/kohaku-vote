import { TIMETABLE } from '../../../shared/event';

/** 境目の波を表す点の数 */
export const WAVE_POINTS = 16;
/** しずくの数。出場者の人数と、アイコンの1つ */
export const DROP_COUNT = TIMETABLE.length + 1;
/** 同時に広がる音の輪の数 */
export const RING_COUNT = 5;

export const VERTEX_SHADER = `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0, 1);
}`;

// 紅と白の液体・しずくを「面までの距離」で表し、なめらかにつながるように足し合わせる。
// 距離が負の所が液体の内側になる
export const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec2 uSize;               // 画面の大きさ（CSS ピクセル）
uniform float uPixelRatio;
uniform bool uSideways;           // true なら紅が左・白が右、false なら紅が上・白が下
uniform float uWave[${WAVE_POINTS}];
uniform vec2 uEdges;              // 紅の端と、白の端
uniform float uSlope;             // 境目の傾き
uniform vec4 uDrops[${DROP_COUNT}];           // 中心 xy・半径・組（0 が紅、1 が白）
uniform float uStickiness;        // 大きいほど、離れたしずくどうしがつながる
uniform vec3 uBell;               // 中心 xy・半径
uniform vec4 uRings[${RING_COUNT}];           // 中心 xy・半径・強さ
out vec4 outColor;

const vec3 BLACK = vec3(.027, .027, .035);
const vec3 RED = vec3(.835, .047, .125);
const vec3 WHITE = vec3(.965, .965, .955);

float smoothMin(float a, float b, float k) {
  float e = max(k - abs(a - b), 0.) / k;
  return min(a, b) - e * e * k * .25;
}

// 波の点の間を、なめらかな曲線（Catmull-Rom）でつなぐ
float waveAt(float along) {
  float x = clamp(along, 0., 1.) * ${WAVE_POINTS - 1}.;
  int i = int(min(x, ${WAVE_POINTS - 2}.));
  float t = x - float(i);
  float p0 = uWave[max(i - 1, 0)];
  float p1 = uWave[i];
  float p2 = uWave[i + 1];
  float p3 = uWave[min(i + 2, ${WAVE_POINTS - 1})];
  return p1 + .5 * t * (p2 - p0 + t * (2. * p0 - 5. * p1 + 4. * p2 - p3 + t * (3. * (p1 - p2) + p3 - p0)));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, 0.) / uPixelRatio;
  p.y = uSize.y - gl_FragCoord.y / uPixelRatio;

  // 音の輪が通る所は、見る位置をずらしてゆがませる
  float glow = 0.;
  for (int i = 0; i < ${RING_COUNT}; i++) {
    vec4 ring = uRings[i];
    if (ring.w < .1) continue;
    vec2 fromCenter = p - ring.xy;
    float distance = max(length(fromCenter), 1.);
    float offset = (distance - ring.z) / (20. + ring.z * .07);
    float strength = exp(-offset * offset);
    p -= fromCenter / distance * ring.w * strength;
    glow += strength * min(ring.w * .012, .16);
  }

  // 境目に沿う向き（along）と、横切る向き（across）
  float alongLength = uSideways ? uSize.y : uSize.x;
  float along = (uSideways ? p.y : p.x) / alongLength;
  float across = uSideways ? p.x : p.y;
  float gradient = uSlope / alongLength;
  float normalize = 1. / sqrt(1. + gradient * gradient);
  float wave = waveAt(along);
  float tilt = (along - .5) * uSlope;
  float red = (across - (uEdges.x - tilt) - wave) * normalize;
  float white = ((uEdges.y - tilt) + wave - across) * normalize;

  for (int i = 0; i < ${DROP_COUNT}; i++) {
    vec4 drop = uDrops[i];
    if (drop.z < .5) continue;
    float distance = length(p - drop.xy) - drop.z;
    if (drop.w < .5) red = smoothMin(red, distance, uStickiness);
    else white = smoothMin(white, distance, uStickiness);
  }

  // 鐘のまわりを丸く空ける
  if (uBell.z > .5) {
    float hole = length(p - uBell.xy) - uBell.z;
    float k = uBell.z * .9;
    red = -smoothMin(-red, hole, k);
    white = -smoothMin(-white, hole, k);
  }

  float redCover = smoothstep(.7, -.7, red);
  float whiteCover = smoothstep(.7, -.7, white) * (white < red ? 1. : 0.);
  vec3 color = BLACK + glow * .5;
  color = mix(color, RED + glow * vec3(.5, .35, .4), redCover);
  color = mix(color, WHITE - glow * .55, whiteCover);
  outColor = vec4(color, 1.);
}`;
