// Reconnaît les gestes de SPEC.md §2. Un contact ne produit qu'un geste : le premier engagé l'emporte,
// et rien d'autre ne démarre avant que tous les doigts soient levés.
// Délais et distance de double tap : ceux d'Android (ViewConfiguration).
const DOUBLE_TAP = 300; // ms entre deux taps
const DOUBLE_TAP_DISTANCE = 100; // px
const APPUI_LONG = 500; // ms
const TOLERANCE = 10; // px, au-delà le doigt glisse
const SWIPE = 60; // px
const SWIPE_DUREE = 800; // ms
const SWIPE_AXE = 1.5; // l'axe du swipe domine l'autre d'au moins ce rapport

// surface : élément qui reçoit les doigts. zoneTemps : élément qui délimite la zone temps, sans les intercepter.
// actions : actif() -> gestes écoutés ou non, tap, doubleTap, swipe(direction), deuxDoigts(actif),
// appuiLong(tenu) : vrai dès l'appui reconnu, faux au relâchement ou si un second doigt se pose ; et pour le temps :
// tempsTouche, tempsDebut() -> accepté ou non, tempsGlisse(dx), tempsAnnule.
export function ecouterGestes(surface, zoneTemps, actions) {
  const doigts = new Set();
  let mode = 'fini'; // contact, glisse, temps, appui, deuxDoigts ou fini
  let depart; // premier contact
  let dernierX;
  let tapEnAttente; // { x, y, minuteur }
  let minuteurAppui;

  const dansZoneTemps = ({ clientX: x, clientY: y }) => {
    const { left, right, top, bottom } = zoneTemps.getBoundingClientRect();
    return x >= left && x <= right && y >= top && y <= bottom;
  };

  const oublierTap = () => {
    clearTimeout(tapEnAttente.minuteur);
    tapEnAttente = undefined;
  };

  const confirmerTap = () => {
    oublierTap();
    actions.tap();
  };

  surface.addEventListener('pointerdown', (e) => {
    if (e.button || !actions.actif()) return;
    doigts.add(e.pointerId);

    if (doigts.size > 1) {
      if (mode === 'fini' || mode === 'temps') return;
      clearTimeout(minuteurAppui);
      if (mode === 'appui') {
        mode = 'fini';
        actions.appuiLong(false);
        return;
      }
      mode = 'deuxDoigts';
      actions.deuxDoigts(true);
      return;
    }

    surface.setPointerCapture(e.pointerId);
    const temps = dansZoneTemps(e);
    let second = false;
    if (tapEnAttente) {
      second = !temps && Math.hypot(e.clientX - tapEnAttente.x, e.clientY - tapEnAttente.y) <= DOUBLE_TAP_DISTANCE;
      if (second) oublierTap();
      else confirmerTap();
    }
    depart = { x: e.clientX, y: e.clientY, t: e.timeStamp, temps, second };
    mode = 'contact';
    // Un second tap tenu trop longtemps ne doit pas écraser le cadrage sauvegardé.
    if (!temps && !second) {
      minuteurAppui = setTimeout(() => {
        mode = 'appui';
        actions.appuiLong(true);
      }, APPUI_LONG);
    }
  });

  surface.addEventListener('pointermove', (e) => {
    if (!doigts.has(e.pointerId)) return;
    if (mode === 'contact') {
      const dx = e.clientX - depart.x, dy = e.clientY - depart.y;
      if (Math.hypot(dx, dy) <= TOLERANCE) return;
      clearTimeout(minuteurAppui);
      mode = 'glisse';
      if (depart.temps) mode = Math.abs(dx) > Math.abs(dy) && actions.tempsDebut() ? 'temps' : 'fini';
      depart.id = e.pointerId;
      dernierX = e.clientX;
    } else if (mode === 'temps' && e.pointerId === depart.id) {
      actions.tempsGlisse(e.clientX - dernierX);
      dernierX = e.clientX;
    }
  });

  const lever = (e) => {
    if (!doigts.delete(e.pointerId)) return;
    clearTimeout(minuteurAppui);
    const annule = e.type === 'pointercancel';

    if (mode === 'deuxDoigts') {
      if (doigts.size < 2) actions.deuxDoigts(false);
    } else if (mode === 'appui') {
      actions.appuiLong(false);
    } else if (mode === 'temps') {
      if (e.pointerId !== depart.id) return;
      if (annule) actions.tempsAnnule();
      mode = 'fini';
    } else if (!annule && mode === 'contact') {
      if (e.timeStamp - depart.t < APPUI_LONG) toucher(e);
    } else if (!annule && mode === 'glisse') {
      glisser(e);
    }
    if (!doigts.size) mode = 'fini';
  };
  surface.addEventListener('pointerup', lever);
  surface.addEventListener('pointercancel', lever);
  surface.addEventListener('contextmenu', (e) => e.preventDefault());

  function toucher(e) {
    if (depart.temps) actions.tempsTouche();
    else if (depart.second) actions.doubleTap();
    else tapEnAttente = { x: e.clientX, y: e.clientY, minuteur: setTimeout(confirmerTap, DOUBLE_TAP) };
  }

  function glisser(e) {
    if (e.timeStamp - depart.t > SWIPE_DUREE) return;
    const dx = e.clientX - depart.x, dy = e.clientY - depart.y;
    if (Math.abs(dx) >= SWIPE && Math.abs(dx) > SWIPE_AXE * Math.abs(dy)) actions.swipe(dx < 0 ? 'gauche' : 'droite');
    else if (-dy >= SWIPE && -dy > SWIPE_AXE * Math.abs(dx)) actions.swipe('haut');
  }
}
