export function startSignature(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.strokeStyle = '#1a202c';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

export function typedSignature(typedName: string) {
  // Render cursive text to offscreen canvas
  const offscreen = document.createElement('canvas');
  offscreen.width = 400;
  offscreen.height = 120;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, offscreen.width, offscreen.height);
  ctx.font = 'italic 44px "Brush Script MT", "Caveat", "Segoe Script", cursive, sans-serif';
  ctx.fillStyle = '#1a202c';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(typedName.trim(), offscreen.width / 2, offscreen.height / 2);

  return offscreen;
}
