'use strict';
// Map rotation for Leaflet: NavAid's own code, on top of Leaflet 1.9.4 (BSD), which has none.
//
// Leaflet keeps two pixel frames: CONTAINER points (the screen) and LAYER points (where tiles and
// shapes are placed), the second a plain shift of the first (the map pane's pan). Here there is one
// more step between them. The tile and overlay panes sit in a `rotatePane`, which CSS turns:
//
//     container = turn(layer) + shift + map pane position
//
// Everything Leaflet places in layer points keeps working untouched, and everything that asks for a
// screen position gets it through the two conversions below. Markers and tooltips sit in a
// `norotatePane`, which is not turned: they stay upright, placed at the turned point.
//
// `shift` changes only when the bearing does, or on a full view reset. Leaflet's pixel origin is
// chosen to suit it (_getNewPixelOrigin), so a pan, a zoom, a pinch and a zoom animation all run in
// one steady frame, and the middle of the screen stays put while the map turns.
//
// On for a map made with `rotate: true`. It adds map.setBearing(degrees), map.getBearing() (0-360,
// clockwise turn of the picture), the event 'rotate' on every setBearing, 'rotateend' after a
// two-finger turn, and the option/handler `touchRotate`.
// Not handled, because NavAid does not use them: popups, maxBounds, and a dragged marker's autoPan.
(function mapRotate() {
  if (typeof L === 'undefined') return;
  const RAD = Math.PI / 180;
  const MapProto = L.Map.prototype;

  // Replace a method on a prototype; the new one gets the old one as its first argument.
  function wrap(proto, name, fn) {
    const old = proto[name];
    proto[name] = function (...args) { return fn.call(this, old, ...args); };
  }
  const spin = (p, cos, sin) => L.point(p.x * cos - p.y * sin, p.x * sin + p.y * cos);
  const turnVec = (map, p) => spin(p, map._turn.cos, map._turn.sin);
  const unturnVec = (map, p) => spin(p, map._turn.cos, -map._turn.sin);
  // A layer point in the map pane's own frame: where an upright marker goes.
  const layerToPane = (map, p) => turnVec(map, p).add(map._turn.shift);
  const paneToLayer = (map, p) => unturnVec(map, p.subtract(map._turn.shift));
  const isTurned = (map) => !!(map && map._turn && (map._turn.deg || map._turn.shift.x || map._turn.shift.y));
  // The upright box that holds a w x h box once it is turned (either way: it is the same box).
  function boxAround(map, size) {
    const c = Math.abs(map._turn.cos), s = Math.abs(map._turn.sin);
    return L.point(size.x * c + size.y * s, size.x * s + size.y * c);
  }
  const halfSize = (map) => map.getSize().divideBy(2);

  function applyTurn(map) {
    const { deg, shift } = map._turn;
    map._rotatePane.style.transform = isTurned(map)
      ? `translate3d(${shift.x}px, ${shift.y}px, 0) rotate(${deg}deg)` : '';
  }
  // Turn to `deg` so that layer point `l` shows at map-pane point `p`.
  function setTurn(map, deg, l, p) {
    const quarter = deg % 90 === 0 ? deg / 90 : -1;            // exact, not 6e-17
    const cos = quarter < 0 ? Math.cos(deg * RAD) : [1, 0, -1, 0][quarter];
    const sin = quarter < 0 ? Math.sin(deg * RAD) : [0, 1, 0, -1][quarter];
    let shift = p.subtract(spin(l, cos, sin));
    // North up: whole pixels, or every tile would be drawn between pixels, and blurred.
    if (!deg) shift = shift.round();
    map._turn = { deg, cos, sin, shift };
    applyTurn(map);
  }

  // --- the map ---------------------------------------------------------------------------------
  L.Map.mergeOptions({ rotate: false, touchRotate: false });

  wrap(MapProto, '_initPanes', function (old) {
    old.call(this);
    if (!this.options.rotate) return;
    this._turn = { deg: 0, cos: 1, sin: 0, shift: L.point(0, 0) };
    this._rotatePane = this.createPane('rotatePane');
    this._norotatePane = this.createPane('norotatePane');
    this._rotatePane.style.transformOrigin = '0 0';
    for (const n of ['tilePane', 'overlayPane']) this._rotatePane.appendChild(this.getPane(n));
    for (const n of ['shadowPane', 'markerPane', 'tooltipPane', 'popupPane']) this._norotatePane.appendChild(this.getPane(n));
  });

  L.Map.include({
    getBearing() { return this._turn ? this._turn.deg : 0; },

    setBearing(degrees) {
      const d = Number(degrees);
      if (!this._turn || !Number.isFinite(d)) return this;
      const deg = ((d % 360) + 360) % 360;
      if (deg !== this._turn.deg) {
        // About the middle of the screen, wherever the map has been panned to.
        const mid = this._loaded ? halfSize(this).subtract(this._getMapPanePos()) : L.point(0, 0);
        setTurn(this, deg, paneToLayer(this, mid), mid);
      }
      return this.fire('rotate');
    },
  });

  wrap(MapProto, 'containerPointToLayerPoint', function (old, point) {
    const p = old.call(this, point);
    return isTurned(this) ? paneToLayer(this, p) : p;
  });
  wrap(MapProto, 'layerPointToContainerPoint', function (old, point) {
    return old.call(this, isTurned(this) ? layerToPane(this, L.point(point)) : point);
  });

  // The origin that puts `center` in the middle of the screen with the turn as it stands.
  wrap(MapProto, '_getNewPixelOrigin', function (old, center, zoom) {
    if (!isTurned(this)) return old.call(this, center, zoom);
    return this.project(center, zoom).subtract(this.containerPointToLayerPoint(halfSize(this))).round();
  });
  // A full reset puts the map pane back at 0,0: start the turn afresh there too, about the middle.
  wrap(MapProto, '_resetView', function (old, ...args) {
    if (this._turn) {
      const mid = halfSize(this);
      setTurn(this, this._turn.deg, mid, mid);
    }
    return old.apply(this, args);
  });

  wrap(MapProto, 'getPixelBounds', function (old, center, zoom) {
    if (!isTurned(this)) return old.call(this, center, zoom);
    const z = zoom === undefined ? this.getZoom() : zoom;
    const mid = center ? this.project(center, z)
      : this.getPixelOrigin().add(this.containerPointToLayerPoint(halfSize(this)));
    const half = boxAround(this, this.getSize()).divideBy(2);
    return L.bounds(mid.subtract(half), mid.add(half));
  });
  // Offsets handed to panBy are screen pixels.
  wrap(MapProto, '_getCenterOffset', function (old, latlng) {
    return isTurned(this) ? this.latLngToContainerPoint(latlng).subtract(halfSize(this)) : old.call(this, latlng);
  });
  wrap(MapProto, 'panBy', function (old, offset, options) {
    const by = L.point(offset).round();
    // Leaflet jumps, rather than slides, over more than a screenful: it adds the offset on the chart.
    if (isTurned(this) && !(options && options.animate === true) && !this.getSize().contains(by)) {
      this._resetView(this.containerPointToLatLng(halfSize(this).add(by)), this.getZoom());
      return this;
    }
    return old.call(this, offset, options);
  });
  // Used when a marker takes the keyboard focus: just enough of a pan to show it.
  wrap(MapProto, 'panInside', function (old, latlng, options) {
    if (!isTurned(this)) return old.call(this, latlng, options);
    const o = options || {};
    const min = L.point(o.paddingTopLeft || o.padding || [0, 0]);
    const max = this.getSize().subtract(L.point(o.paddingBottomRight || o.padding || [0, 0]));
    const p = this.latLngToContainerPoint(latlng);
    const over = (v, lo, hi) => (v < lo ? v - lo : v > hi ? v - hi : 0);
    const by = L.point(over(p.x, min.x, max.x), over(p.y, min.y, max.y));
    return by.x || by.y ? this.panBy(by, o) : this;
  });

  // Fitting: the box to fit is the turned one.
  wrap(MapProto, 'getBoundsZoom', function (old, bounds, inside, padding) {
    if (!isTurned(this)) return old.call(this, bounds, inside, padding);
    const b = L.latLngBounds(bounds), z = this.getZoom() || 0;
    const need = boxAround(this, L.bounds(this.project(b.getSouthEast(), z), this.project(b.getNorthWest(), z)).getSize());
    const room = this.getSize().subtract(L.point(padding || [0, 0]));
    const scale = Math[inside ? 'max' : 'min'](room.x / need.x, room.y / need.y);
    return snapZoom(this, this.getScaleZoom(scale, z), inside);
  });
  function snapZoom(map, zoom, up) {
    const snap = map.options.zoomSnap;
    let z = zoom;
    if (snap) {
      z = Math.round(z / (snap / 100)) * (snap / 100);        // forgive a hair under a step
      z = Math[up ? 'ceil' : 'floor'](z / snap) * snap;
    }
    return Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), z));
  }
  // Uneven padding moves the middle on the screen, which is another direction on the chart.
  wrap(MapProto, '_getBoundsCenterZoom', function (old, bounds, options) {
    const r = old.call(this, bounds, options);
    if (!isTurned(this)) return r;
    const o = options || {};
    const by = L.point(o.paddingBottomRight || o.padding || [0, 0])
      .subtract(L.point(o.paddingTopLeft || o.padding || [0, 0])).divideBy(2);
    if (!by.x && !by.y) return r;
    const c = this.project(r.center, r.zoom).subtract(by).add(unturnVec(this, by));
    return { center: this.unproject(c, r.zoom), zoom: r.zoom };
  });

  // --- tiles -----------------------------------------------------------------------------------
  // The tiles a turned screen can show: the upright box around it.
  wrap(L.GridLayer.prototype, '_getTiledPixelBounds', function (old, center) {
    const b = old.call(this, center);
    if (!isTurned(this._map)) return b;
    const mid = b.getCenter(), half = boxAround(this._map, b.getSize()).divideBy(2);
    return L.bounds(mid.subtract(half), mid.add(half));
  });
  wrap(L.GridLayer.prototype, 'getEvents', function (old) {
    const ev = old.call(this);
    // Fill the corners a turn uncovers, a few times a second. One function a layer: map.off() asks
    // for the events again, and a new function there would never be removed.
    if (!this._onTurn) this._onTurn = L.Util.throttle(function () { if (this._map) this._update(); }, 200, this);
    ev.rotate = this._onTurn;
    return ev;
  });

  // --- vector shapes (canvas and SVG) ----------------------------------------------------------
  const RendererProto = L.Renderer.prototype;
  wrap(RendererProto, '_update', function (old) {
    old.call(this);
    const map = this._map;
    if (!map || !map._turn) return;
    if (isTurned(map)) {
      const mid = map.containerPointToLayerPoint(halfSize(map));
      const half = boxAround(map, map.getSize().multiplyBy(1 + 2 * this.options.padding)).divideBy(2);
      const min = mid.subtract(half).round();
      this._bounds = L.bounds(min, min.add(half.multiplyBy(2)).round());
    }
    this._originAtUpdate = map.getPixelOrigin();
  });
  // While zooming, the drawing is moved and scaled until the next repaint. In pixels all the way:
  // through a latitude, which stops at +-85, a drawing that reaches past the top of the world
  // (a continent on the screen) was put hundreds of pixels too low.
  wrap(RendererProto, '_updateTransform', function (old, center, zoom) {
    const map = this._map;
    if (!map || !map._turn || !this._bounds || !this._originAtUpdate) return old.call(this, center, zoom);
    const scale = map.getZoomScale(zoom, this._zoom);
    const at = this._bounds.min.add(this._originAtUpdate).multiplyBy(scale)
      .subtract(map._getNewPixelOrigin(center, zoom));
    L.DomUtil.setTransform(this._container, at, scale);
  });
  // CSS turns what is already drawn, so a turn needs a repaint only for the corners it uncovers. A
  // repaint per frame cost a phone 12-14 s for a 90 degree turn of the dial. So: once the turn
  // pauses (a phone draws a frame of a turn every 250-400 ms, hence 400), at most every 1.5 s during
  // a long one, and at the end. A plain throttle did not help: one repaint outlasts any sensible gap.
  const SETTLE_MS = 400, MAX_GAP_MS = 1500;
  wrap(RendererProto, 'getEvents', function (old) {
    const ev = old.call(this);
    if (!this._onTurn) {
      // `since`: when this stretch of turning started, or last repainted.
      let since = 0, timer = null;
      const repaint = () => { clearTimeout(timer); timer = null; if (this._map) this._update(); };
      this._onTurn = () => {
        const now = Date.now();
        if (!timer) since = now;
        else if (now - since >= MAX_GAP_MS) { repaint(); since = now; }
        clearTimeout(timer);
        timer = setTimeout(repaint, SETTLE_MS);
      };
      this._onTurnEnd = repaint;
    }
    ev.rotate = this._onTurn;
    ev.rotateend = this._onTurnEnd;
    return ev;
  });

  // --- markers and tooltips: upright -----------------------------------------------------------
  const upright = (layer) => isTurned(layer._map) && !layer._map._rotatePane.contains(layer.getPane());
  const MarkerProto = L.Marker.prototype;
  wrap(MarkerProto, '_setPos', function (old, pos) {
    return old.call(this, upright(this) ? layerToPane(this._map, pos).round() : pos);
  });
  wrap(MarkerProto, 'getEvents', function (old) {
    const ev = old.call(this);
    ev.rotate = this.update;
    return ev;
  });
  // Dragging moves the icon on the screen; Leaflet reads its place as a layer point. The drag
  // handler's class is not exported, so it is reached through the first marker that has one.
  let dragPatched = false;
  wrap(MarkerProto, '_initInteraction', function (old) {
    old.call(this);
    if (dragPatched || !this.dragging) return;
    dragPatched = true;
    // Off and on again round the patch: an enabled handler has already hooked up Leaflet's own.
    const on = this.dragging.enabled();
    if (on) this.dragging.disable();
    wrap(Object.getPrototypeOf(this.dragging), '_onDrag', function (oldDrag, e) {
      const m = this._marker;
      if (!upright(m)) return oldDrag.call(this, e);
      const at = L.DomUtil.getPosition(m._icon);
      if (m._shadow) L.DomUtil.setPosition(m._shadow, at);
      m._latlng = m._map.layerPointToLatLng(paneToLayer(m._map, at));
      e.latlng = m._latlng;
      e.oldLatLng = this._oldLatLng;
      m.fire('move', e).fire('drag', e);
    });
    if (on) this.dragging.enable();
  });

  wrap(L.Tooltip.prototype, '_setPosition', function (old, pos) {
    old.call(this, pos);
    if (!upright(this)) return;
    const el = this._container;
    L.DomUtil.setPosition(el, L.DomUtil.getPosition(el).add(layerToPane(this._map, pos)).subtract(pos).round());
  });
  wrap(L.Tooltip.prototype, 'getEvents', function (old) {
    const ev = old.call(this);
    ev.rotate = this._updatePosition;
    return ev;
  });

  // --- gestures --------------------------------------------------------------------------------
  // The switch for the two-finger turn; the pinch below reads it.
  L.Map.TouchRotate = L.Handler.extend({ addHooks() {}, removeHooks() {} });
  L.Map.addInitHook('addHandler', 'touchRotate', L.Map.TouchRotate);

  const PinchProto = L.Map.TouchZoom.prototype;
  const fingers = (map, e) => [0, 1].map((i) => map.mouseEventToContainerPoint(e.touches[i]));
  const angleOf = ([a, b]) => Math.atan2(b.y - a.y, b.x - a.x) / RAD;
  wrap(PinchProto, '_onTouchStart', function (old, e) {
    const already = this._zooming;
    old.call(this, e);
    if (already || !this._zooming || !this._map._turn) return;
    this._startAngle = angleOf(fingers(this._map, e));
    this._startBearing = this._map.getBearing();
    this._bearing = null;                                     // no turn yet
  });
  wrap(PinchProto, '_onTouchMove', function (old, e) {
    const map = this._map;
    if (!map._turn) return old.call(this, e);
    if (!e.touches || e.touches.length !== 2 || !this._zooming) return;
    const pts = fingers(map, e);
    const scale = pts[0].distanceTo(pts[1]) / this._startDist;
    const turnBy = map.touchRotate && map.touchRotate.enabled() ? angleOf(pts) - this._startAngle : 0;
    const about = map.options.touchZoom === 'center' ? null : this._pinchStartLatLng;
    const moved = about ? pts[0].add(pts[1]).divideBy(2).subtract(this._centerPoint) : L.point(0, 0);
    if (scale === 1 && !turnBy && !moved.x && !moved.y) return;

    this._zoom = map.getScaleZoom(scale, this._startZoom);
    if (!map.options.bounceAtZoomLimits) this._zoom = map._limitZoom(this._zoom);
    const bearing = this._startBearing + turnBy;
    if (turnBy || this._bearing !== null) this._bearing = bearing;
    // The ground first under the fingers stays under them, at the new zoom and bearing.
    this._center = about
      ? map.unproject(map.project(about, this._zoom)
        .subtract(spin(moved, Math.cos(bearing * RAD), -Math.sin(bearing * RAD))), this._zoom)
      : this._startLatLng;

    if (!this._moved) { map._moveStart(true, false); this._moved = true; }
    L.Util.cancelAnimFrame(this._animRequest);
    this._animRequest = L.Util.requestAnimFrame(() => {
      if (this._bearing !== null) map.setBearing(this._bearing);
      map._move(this._center, this._zoom, { pinch: true, round: false });
    }, this, true);
    L.DomEvent.preventDefault(e);
  });
  wrap(PinchProto, '_onTouchEnd', function (old, e) {
    const map = this._map;
    const turned = map._turn && this._zooming && this._moved && this._bearing !== null;
    if (turned) map.setBearing(this._bearing);                // the last move may still be waiting
    old.call(this, e);
    if (turned) map.fire('rotateend');
  });

  // Shift-drag a box: Leaflet fits the ground between two opposite corners, which on a turned map
  // is another shape altogether. Fit the box as it was drawn.
  wrap(L.Map.BoxZoom.prototype, '_onMouseUp', function (old, e) {
    const map = this._map;
    if (!isTurned(map)) return old.call(this, e);
    if (e.which !== 1 && e.button !== 1) return;
    this._finish();
    if (!this._moved) return;
    this._clearDeferredResetState();
    this._resetStateTimeout = setTimeout(() => this._resetState(), 0);
    const box = L.bounds(this._startPoint, this._point), size = box.getSize(), room = map.getSize();
    const bounds = L.latLngBounds([box.min, box.max, box.getTopRight(), box.getBottomLeft()]
      .map((p) => map.containerPointToLatLng(p)));
    const zoom = map.getScaleZoom(Math.min(room.x / size.x, room.y / size.y), map.getZoom());
    map.setView(map.containerPointToLatLng(box.getCenter()), snapZoom(map, zoom, false));
    map.fire('boxzoomend', { boxZoomBounds: bounds });
  });
}());
