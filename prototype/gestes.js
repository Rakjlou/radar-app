// Reconnaît les gestes de SPEC.md §2. Un contact ne produit qu'un geste : le premier engagé l'emporte,
// et rien d'autre ne démarre avant que tous les doigts soient levés.
// Délais et distance de double tap : ceux d'Android (ViewConfiguration).
const DOUBLE_TAP = 300; // ms entre deux taps
const DOUBLE_TAP_DISTANCE = 100; // px
const APPUI_LONG = 500; // ms
const TOLERANCE = 10; // px, au-delà le doigt glisse
const AXE = 1.5; // un axe est choisi dès qu'il domine l'autre de ce rapport
const AXE_DISTANCE = 30; // px, au-delà un glissement en diagonale prend l'axe le plus parcouru
const SECOND_DOIGT = 200; // ms, un second doigt posé plus tôt change le glissement en geste à deux doigts

// surface : élément qui reçoit les doigts.
// actions : actif() -> gestes écoutés ou non, tap({ x, y }), doubleTap, deuxDoigts(actif),
// appuiLong(tenu) : vrai dès l'appui reconnu, faux au relâchement ou si un second doigt se pose,
// temps et zoom : { debut(), glisse(px), fin(annule) }, le premier à l'horizontale, le second à la verticale.
export function ecouterGestes(surface, actions) {
  const doigts = new Set();
  let mode = 'fini'; // contact, glisse (axe pas encore choisi), temps, zoom, appui, deuxDoigts ou fini
  let depart; // premier contact
  let dernier; // dernière position prise en compte par temps ou zoom
  let tapEnAttente; // { x, y, minuteur }
  let minuteurAppui;

  const enGlissement = () => mode === 'temps' || mode === 'zoom';

  const oublierTap = () => {
    clearTimeout(tapEnAttente.minuteur);
    tapEnAttente = undefined;
  };

  const confirmerTap = () => {
    const { x, y } = tapEnAttente;
    oublierTap();
    actions.tap({ x, y });
  };

  surface.addEventListener('pointerdown', (e) => {
    if (e.button || !actions.actif()) return;
    doigts.add(e.pointerId);

    if (doigts.size > 1) {
      if (mode === 'fini' || mode === 'deuxDoigts') return;
      if (enGlissement()) {
        if (e.timeStamp - depart.t > SECOND_DOIGT) return;
        actions[mode].fin(true);
      }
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
    let second = false;
    if (tapEnAttente) {
      second = Math.hypot(e.clientX - tapEnAttente.x, e.clientY - tapEnAttente.y) <= DOUBLE_TAP_DISTANCE;
      if (second) oublierTap();
      else confirmerTap();
    }
    depart = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, second };
    mode = 'contact';
    // Un second tap tenu trop longtemps ne doit pas écraser le cadrage sauvegardé.
    if (!second) {
      minuteurAppui = setTimeout(() => {
        mode = 'appui';
        actions.appuiLong(true);
      }, APPUI_LONG);
    }
  });

  surface.addEventListener('pointermove', (e) => {
    if (!doigts.has(e.pointerId) || e.pointerId !== depart.id) return;
    if (mode === 'contact' || mode === 'glisse') {
      const dx = Math.abs(e.clientX - depart.x), dy = Math.abs(e.clientY - depart.y);
      const distance = Math.hypot(dx, dy);
      if (mode === 'contact' && distance <= TOLERANCE) return;
      clearTimeout(minuteurAppui);
      mode = 'glisse';
      if (distance <= AXE_DISTANCE && Math.max(dx, dy) < AXE * Math.min(dx, dy)) return;
      mode = dx > dy ? 'temps' : 'zoom';
      actions[mode].debut();
    } else if (enGlissement()) {
      actions[mode].glisse(mode === 'temps' ? e.clientX - dernier.x : e.clientY - dernier.y);
    }
    dernier = { x: e.clientX, y: e.clientY };
  });

  const lever = (e) => {
    if (!doigts.delete(e.pointerId)) return;
    clearTimeout(minuteurAppui);
    const annule = e.type === 'pointercancel';

    if (mode === 'deuxDoigts') {
      if (doigts.size < 2) actions.deuxDoigts(false);
    } else if (mode === 'appui') {
      actions.appuiLong(false);
    } else if (enGlissement()) {
      if (e.pointerId !== depart.id) return;
      actions[mode].fin(annule);
      mode = 'fini';
    } else if (!annule && mode === 'contact' && e.timeStamp - depart.t < APPUI_LONG) {
      toucher(e);
    }
    if (!doigts.size) mode = 'fini';
  };
  surface.addEventListener('pointerup', lever);
  surface.addEventListener('pointercancel', lever);
  surface.addEventListener('contextmenu', (e) => e.preventDefault());

  function toucher(e) {
    if (depart.second) actions.doubleTap();
    else tapEnAttente = { x: e.clientX, y: e.clientY, minuteur: setTimeout(confirmerTap, DOUBLE_TAP) };
  }
}
