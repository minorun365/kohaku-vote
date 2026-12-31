import { DROP_COUNT, FRAGMENT_SHADER, VERTEX_SHADER, WAVE_POINTS } from './shader';

/** 1コマを描くのに要る値。長さは CSS ピクセル */
export type Frame = {
  width: number;
  height: number;
  pixelRatio: number;
  sideways: boolean;
  wave: Float32Array;
  redEdge: number;
  whiteEdge: number;
  slope: number;
  /** 4つで1組：中心 x・中心 y・半径・組（0 が紅、1 が白） */
  drops: Float32Array;
  stickiness: number;
  bell: { x: number; y: number; radius: number };
  /** 4つで1組：中心 x・中心 y・半径・強さ */
  rings: Float32Array;
};
export type Painter = (frame: Frame) => void;

const RED = '#d50c20';
const WHITE = '#f6f6f4';
const BLACK = '#070709';

export const createPainter = (canvas: HTMLCanvasElement): Painter =>
  createWebGlPainter(canvas) ?? createFlatPainter(canvas);

export function createWebGlPainter(canvas: HTMLCanvasElement): Painter | undefined {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) return undefined;

  const program = gl.createProgram();
  const attach = (type: GLenum, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  };
  attach(gl.VERTEX_SHADER, VERTEX_SHADER);
  attach(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('液体のシェーダーを用意できませんでした', gl.getProgramInfoLog(program));
    return undefined;
  }
  gl.useProgram(program);

  // 画面全体を覆う三角形を1つだけ置き、中身はフラグメントシェーダーで描く
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const locate = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    size: locate('uSize'),
    pixelRatio: locate('uPixelRatio'),
    sideways: locate('uSideways'),
    wave: locate('uWave'),
    edges: locate('uEdges'),
    slope: locate('uSlope'),
    drops: locate('uDrops'),
    stickiness: locate('uStickiness'),
    bell: locate('uBell'),
    rings: locate('uRings'),
  };

  return (frame) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.size, frame.width, frame.height);
    gl.uniform1f(uniforms.pixelRatio, frame.pixelRatio);
    gl.uniform1i(uniforms.sideways, frame.sideways ? 1 : 0);
    gl.uniform1fv(uniforms.wave, frame.wave);
    gl.uniform2f(uniforms.edges, frame.redEdge, frame.whiteEdge);
    gl.uniform1f(uniforms.slope, frame.slope);
    gl.uniform4fv(uniforms.drops, frame.drops);
    gl.uniform1f(uniforms.stickiness, frame.stickiness);
    gl.uniform3f(uniforms.bell, frame.bell.x, frame.bell.y, frame.bell.radius);
    gl.uniform4fv(uniforms.rings, frame.rings);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

/** WebGL2 の無い端末用。しずくのつながりと音の輪を省き、同じ形を平らに塗る */
function createFlatPainter(canvas: HTMLCanvasElement): Painter {
  const context = canvas.getContext('2d');
  if (!context) return () => {};

  const fillCircle = (x: number, y: number, radius: number, color: string) => {
    context.fillStyle = color;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  };

  /** 波の線から、画面の外（outside）までを塗る */
  const fillHalf = (frame: Frame, edge: number, outside: number, color: string) => {
    const length = frame.sideways ? frame.height : frame.width;
    const lineTo = (along: number, across: number) =>
      frame.sideways ? context.lineTo(across, along) : context.lineTo(along, across);
    context.fillStyle = color;
    context.beginPath();
    lineTo(0, outside);
    frame.wave.forEach((wave, i) => {
      const along = i / (WAVE_POINTS - 1);
      lineTo(length * along, edge - (along - 0.5) * frame.slope + wave);
    });
    lineTo(length, outside);
    context.fill();
  };

  return (frame) => {
    const { width, height, pixelRatio, drops, bell } = frame;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.fillStyle = BLACK;
    context.fillRect(0, 0, width, height);
    fillHalf(frame, frame.redEdge, -400, RED);
    fillHalf(frame, frame.whiteEdge, Math.max(width, height) + 400, WHITE);
    for (let i = 0; i < DROP_COUNT; i++) {
      const [x = 0, y = 0, radius = 0, side] = drops.subarray(i * 4, i * 4 + 4);
      fillCircle(x, y, radius, side ? WHITE : RED);
    }
    fillCircle(bell.x, bell.y, bell.radius, BLACK);
  };
}
