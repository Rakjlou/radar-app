// Reconnaît les gestes de SPEC.md §2. Un contact ne produit qu'un geste : le premier engagé l'emporte,
// et rien d'autre ne démarre avant que tous les doigts soient levés.
// Délais et distance de double tap : ceux d'Android (ViewConfiguration).
const DOUBLE_TAP = 300; // ms entre deux taps
const DOUBLE_TAP_DISTANCE = 100; // px
const APPUI_LONG = 500; // ms
const TOLERANCE = 10; // px, au-delà le doigt glisse
const AXE = 1.5; // un axe est choisi dès qu'il domine l'autre de ce rapport
const AXE_DISTANCE = 30; // px, au-delà un glissement en diagonale prend l'axe le plus parcouru
// Un swipe est un geste bref, levé en pleine vitesse ; tout autre glissement fait défiler ou zoome.
const SWIPE_ATTENTE = 200; // ms, un geste levé avant n'a encore rien fait défiler
const SWIPE_DUREE = 500; // ms
const SWIPE = 60; // px
const SWIPE_VITESSE = 0.4; // px/ms au lever, comme les pages d'Android (ViewPager : 400 dp/s)
const VITESSE_FENETRE = 100; // ms, derniers instants où la vitesse est mesurée
const SECOND_DOIGT = 200; // ms, un second doigt posé plus tôt change le glissement en geste à deux doigts

// surface : élément qui reçoit les doigts.
// actions : actif() -> gestes écoutés ou non, tap({ x, y }), doubleTap, swipe('gauche', 'droite' ou 'haut'), deuxDoigts(actif),
// appuiLong(tenu) : vrai dès l'appui reconnu, faux au relâchement ou si un second doigt se pose,
// temps et zoom : { debut(), glisse(px), fin(annule) }, le premier à l'horizontale, le second à la verticale.
export function ecouterGestes(surface, actions) {
  const doigts = new Set();
  let mode = 'fini'; // contact, glisse (axe pas encore choisi, ou swipe possible), temps, zoom, appui, deuxDoigts ou fini
  let depart; // premier contact
  let axe; // temps ou zoom, choisi au début du glissement
  let dernier; // dernière position prise en compte par temps ou zoom
  let trace; // positions récentes, pour la vitesse au lever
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
    axe = undefined;
    trace = [];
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
    trace = [...trace.filter(({ t }) => e.timeStamp - t <= VITESSE_FENETRE), { x: e.clientX, y: e.clientY, t: e.timeStamp }];
    if (mode === 'contact' || mode === 'glisse') {
      const dx = Math.abs(e.clientX - depart.x), dy = Math.abs(e.clientY - depart.y);
      const distance = Math.hypot(dx, dy);
      if (mode === 'contact' && distance <= TOLERANCE) return;
      clearTimeout(minuteurAppui);
      mode = 'glisse';
      if (!axe && distance <= AXE_DISTANCE && Math.max(dx, dy) < AXE * Math.min(dx, dy)) return;
      axe ??= dx > dy ? 'temps' : 'zoom';
      const versLeBas = axe === 'zoom' && e.clientY > depart.y; // aucun swipe dans ce sens
      if (!versLeBas && e.timeStamp - depart.t < SWIPE_ATTENTE) return;
      mode = axe;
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
    } else if (enGlissement() || mode === 'glisse') {
      if (e.pointerId !== depart.id) return;
      const direction = annule ? undefined : directionSwipe(e);
      // Un swipe rend d'abord ce que son début a pu faire défiler.
      if (enGlissement()) actions[mode].fin(annule || !!direction);
      mode = 'fini';
      if (direction) actions.swipe(direction);
    } else if (!annule && mode === 'contact' && e.timeStamp - depart.t < APPUI_LONG) {
      toucher(e);
    }
    if (!doigts.size) mode = 'fini';
  };
  surface.addEventListener('pointerup', lever);
  surface.addEventListener('pointercancel', lever);
  surface.addEventListener('contextmenu', (e) => e.preventDefault());

  function directionSwipe(e) {
    const ancien = trace.find(({ t }) => e.timeStamp - t <= VITESSE_FENETRE);
    if (!axe || !ancien || e.timeStamp - depart.t > SWIPE_DUREE) return;
    const c = axe === 'temps' ? 'x' : 'y';
    const fin = { x: e.clientX, y: e.clientY };
    const parcours = fin[c] - depart[c];
    // Vitesse dans le sens du parcours : un doigt qui revient en arrière ne fait pas de swipe.
    const vitesse = Math.sign(parcours) * (fin[c] - ancien[c]) / Math.max(1, e.timeStamp - ancien.t);
    if (Math.abs(parcours) < SWIPE || vitesse < SWIPE_VITESSE) return;
    if (axe === 'temps') return parcours < 0 ? 'gauche' : 'droite';
    if (parcours < 0) return 'haut';
  }

  function toucher(e) {
    if (depart.second) actions.doubleTap();
    else tapEnAttente = { x: e.clientX, y: e.clientY, minuteur: setTimeout(confirmerTap, DOUBLE_TAP) };
  }
}
