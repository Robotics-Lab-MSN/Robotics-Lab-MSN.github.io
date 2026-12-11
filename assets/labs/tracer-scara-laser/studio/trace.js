import {W, H, bounds, coords, framePolygon, interpolate, rect, validatePlan} from './core.js';

export const traceFeed = 1800;
const localBounds = new WeakMap();

function artworkBounds(objects) {
  const corners = [];
  for (const object of objects) {
    if (!object.enabled) continue;
    const shape = object.paths;
    const signature = [object.w, object.h, object.angle, object.mirror, !!object.image].join('/');
    let cached = localBounds.get(shape);
    if (cached?.signature !== signature) {
      const paths = object.image ? [rect(0, 0, 1, 1)] : shape;
      const centered = {...object, x:0, y:0};
      const points = paths.flatMap(path => path.map(point => coords(centered, point)));
      if (!points.length) continue;
      cached = {signature, box:bounds(points)};
      localBounds.set(shape, cached);
    }
    const b = cached.box;
    corners.push([object.x+b.x, object.y+b.y], [object.x+b.x+b.w, object.y+b.y+b.h]);
  }
  if (!corners.length) throw Error('Add enabled artwork to trace.');
  return bounds(corners);
}

export function framePath(boundary, project, profile) {
  if (boundary === 'Build area') return framePolygon(profile, {x:0,y:0,w:W,h:H}, project.cal);
  const box = boundary === 'Stock' ? project.stock : artworkBounds(project.objects);
  return rect(box.x, box.y, box.w, box.h);
}

export function traceFrame(boundary, project, profile) {
  const path = framePath(boundary, project, profile);
  const points = interpolate(path, 1);
  const plan = validatePlan([{points, power:1, speed:traceFeed}], project, profile);
  const wrist = plan.lines[0].wrist.slice(0, -1);
  if (wrist.length < 2) throw Error('The frame is too small to trace.');
  return {wrist, bed:plan.lines[0].bed.slice(0,-1), path};
}

export function surfaceKey(project) {
  const {stock, probe, cal} = project;
  return [stock.x,stock.y,stock.w,stock.h,...probe,cal.sx,cal.sy,cal.angle,cal.shear??0].join('/');
}

