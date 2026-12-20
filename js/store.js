/* Données de l'application : chargement / sauvegarde (navigateur), import / export, jeu de démonstration. */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const D = isNode ? require('./dates.js') : root.PL.dates;
  const B = isNode ? require('./besoins.js') : root.PL.besoins;
  const CLE = 'planning-magasin-v1';

  function uid() { return Math.random().toString(36).slice(2, 10); }

  function etatVide() {
    return { version: 2, parametres: B.parametresParDefaut(), collaborateurs: [], absences: [], besoins: {}, plannings: {}, ouverturesExceptionnelles: {} };
  }

  const ANCIENS = { Vente: 'VEN', Caisse: 'CAI', Logistique: 'LOG' };

  /** Met à niveau des données enregistrées par une version précédente. */
  function normaliser(s) {
    const base = etatVide();
    s = Object.assign(base, s || {});
    const ancien = s.parametres || {};
    s.parametres = Object.assign(B.parametresParDefaut(), ancien);
    s.parametres.ratios = Object.assign(B.parametresParDefaut().ratios, ancien.ratios || {});
    s.parametres.profils = Object.assign(B.parametresParDefaut().profils, ancien.profils || {});
    if (!ancien.activites) {
      // version 1 : postes Vente / Caisse / Logistique
      const acts = B.activitesParDefaut();
      const em = ancien.effectifMin || {}, hf = ancien.heuresFixesJour || {}, fl = ancien.fenetreLogistique;
      acts.forEach(a => {
        const nom = Object.keys(ANCIENS).find(k => ANCIENS[k] === a.code);
        if (nom && em[nom] != null) a.effectifMin = em[nom];
        if (nom && hf[nom] != null) a.heuresFixes = hf[nom];
        if (a.code === 'LOG' && fl) { a.debut = fl.debut; a.fin = fl.fin; }
      });
      (ancien.postes || []).filter(x => !ANCIENS[x]).forEach(x => acts.push({ code: x.slice(0, 3).toUpperCase(), libelle: x, couleur: '#64748b', source: 'fixe', part: 100, effectifMin: em[x] || 0, heuresFixes: hf[x] || 0, debut: '', fin: '' }));
      s.parametres.activites = acts;
      delete s.parametres.postes; delete s.parametres.effectifMin; delete s.parametres.heuresFixesJour; delete s.parametres.fenetreLogistique;
    }
    s.collaborateurs.forEach(c => {
      if (!c.activite) c.activite = ANCIENS[c.poste] || c.poste || 'VEN';
      if (!Array.isArray(c.competences) || !c.competences.length) c.competences = [c.activite];
      delete c.poste;
    });
    s.version = 2;
    return s;
  }

  function charger() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(CLE);
      if (raw) return normaliser(JSON.parse(raw));
    } catch (e) { /* stockage indisponible */ }
    return null;
  }

  function sauver(state) {
    try { if (root.localStorage) root.localStorage.setItem(CLE, JSON.stringify(state)); return true; } catch (e) { return false; }
  }

  /** Jeu de démonstration : une équipe de 10 personnes et des enjeux sur 10 semaines. */
  function demo(lundiDepart) {
    const s = etatVide();
    s.parametres.nom = 'Magasin démo';
    s.parametres.activites.find(a => a.code === 'LOG').heuresFixes = 6;
    s.parametres.activites.find(a => a.code === 'MER').heuresFixes = 3;
    const C = (nom, activite, competences, contratH, type, volontaireDimanche, extra) => Object.assign({ id: uid(), nom, activite, competences, contratH, type, volontaireDimanche, souhaitDimanche: 'journee', joursReposSouhaites: [], actif: true }, extra || {});
    s.collaborateurs = [
      C('Alice Martin', 'VEN', ['VEN', 'CAI'], 35, 'module', true),
      C('Bruno Petit', 'VEN', ['VEN', 'MER'], 35, 'module', true),
      C('Chloé Bernard', 'VEN', ['VEN'], 35, 'module', false, { joursReposSouhaites: [2] }),
      C('David Moreau', 'VEN', ['VEN', 'CAI'], 35, 'module', true, { souhaitDimanche: 'demi' }),
      C('Emma Laurent', 'VEN', ['VEN'], 30, 'partiel_annualise', false),
      C('Farid Haddad', 'VEN', ['VEN', 'MER'], 27, 'partiel_annualise', true),
      C('Gaëlle Roux', 'CAI', ['CAI', 'VEN'], 35, 'module', true),
      C('Hugo Fournier', 'CAI', ['CAI'], 27, 'partiel_annualise', false),
      C('Inès Garnier', 'CAI', ['CAI'], 15, 'fin_semaine', true),
      C('Julien Faure', 'LOG', ['LOG', 'MER'], 35, 'module', false)
    ];
    const lundi = lundiDepart || D.monday(D.iso(new Date()));
    for (let w = -1; w < 10; w++) {
      D.weekDates(D.addDays(lundi, w * 7)).forEach((d, i) => {
        const f = 1 + 0.08 * Math.sin((w * 7 + i) / 3);
        const base = i === 6 ? { ca: 6000, commande: 1500, passages: 160 } : i === 5 ? { ca: 21000, commande: 7000, passages: 560 } : { ca: 11000 + i * 400, commande: 3500, passages: 320 + i * 10 };
        s.besoins[d] = { ca: Math.round(base.ca * f), commande: Math.round(base.commande * f), passages: Math.round(base.passages * f) };
      });
    }
    const alice = s.collaborateurs[0].id, emma = s.collaborateurs[4].id;
    s.absences.push({ id: uid(), collabId: alice, debut: D.addDays(lundi, 7), fin: D.addDays(lundi, 12), type: 'CP', note: 'Congés' });
    s.absences.push({ id: uid(), collabId: emma, debut: D.addDays(lundi, 2), fin: D.addDays(lundi, 2), type: 'F', heureDebut: '09:00', heureFin: '17:00', note: 'Formation produits' });
    return s;
  }

  // ---------- CSV ----------
  function parseCSV(texte) {
    const lignes = texte.replace(/\r/g, '').split('\n').filter(l => l.trim());
    if (!lignes.length) return [];
    const sep = (lignes[0].match(/;/g) || []).length >= (lignes[0].match(/,/g) || []).length ? ';' : ',';
    const entetes = lignes[0].split(sep).map(h => h.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    return lignes.slice(1).map(l => { const v = l.split(sep); const o = {}; entetes.forEach((h, i) => { o[h] = (v[i] || '').trim(); }); return o; });
  }
  const num = v => Number(String(v || '0').replace(/\s/g, '').replace('€', '').replace(',', '.')) || 0;

  /** Date "JJ/MM/AAAA" ou "AAAA-MM-JJ" -> ISO */
  function dateISO(v) {
    if (!v) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'); }
    return null;
  }

  /** Import des enjeux : colonnes date ; ca ; montant_commande ; passages_caisse */
  function importerBesoinsCSV(state, texte) {
    let n = 0;
    parseCSV(texte).forEach(r => {
      const d = dateISO(r.date || r.jour);
      if (!d) return;
      state.besoins[d] = {
        ca: num(r.ca || r.ca_prevu || r.chiffre_affaires),
        commande: num(r.montant_commande || r.mt_commande || r.commande || r.commandes),
        passages: num(r.passages_caisse || r.passages || r.passage_caisse)
      };
      n++;
    });
    return n;
  }

  /** Import des collaborateurs : nom ; poste ; contrat_h ; type ; volontaire_dimanche */
  function importerCollaborateursCSV(state, texte) {
    let n = 0;
    const types = { module: 'module', 'temps plein': 'module', annualise: 'partiel_annualise', partiel_annualise: 'partiel_annualise', 'temps partiel annualise': 'partiel_annualise', partiel: 'partiel', fin_semaine: 'fin_semaine', 'fin de semaine': 'fin_semaine' };
    const acts = state.parametres.activites || [];
    const codeAct = v => {
      v = String(v || '').trim();
      const a = acts.find(x => x.code.toLowerCase() === v.toLowerCase() || x.libelle.toLowerCase() === v.toLowerCase());
      return a ? a.code : (ANCIENS[v] || (acts[0] && acts[0].code) || 'VEN');
    };
    parseCSV(texte).forEach(r => {
      if (!r.nom) return;
      const t = (r.type || r.type_contrat || 'module').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const oui = v => /^(o|oui|y|yes|1|x|vrai|true)$/i.test(String(v || '').trim());
      state.collaborateurs.push({
        id: uid(), nom: r.nom + (r.prenom ? ' ' + r.prenom : ''), activite: codeAct(r.activite || r.poste),
        competences: [codeAct(r.activite || r.poste)].concat(String(r.competences || '').split(/[,/+|]/).map(x => x.trim()).filter(Boolean).map(codeAct)).filter((x, i, t) => t.indexOf(x) === i),
        contratH: num(r.contrat_h || r.contrat || r.heures_contrat || 35), type: types[t] || 'module',
        volontaireDimanche: oui(r.volontaire_dimanche || r.dimanche), souhaitDimanche: /demi/i.test(r.souhait_dimanche || '') ? 'demi' : 'journee',
        joursReposSouhaites: [], actif: true
      });
      n++;
    });
    return n;
  }

  function exporterPlanningCSV(state, lundi) {
    const R = isNode ? require('./rules.js') : root.PL.regles;
    const dates = D.weekDates(lundi);
    const lignes = [['Collaborateur', 'Activité', 'Contrat'].concat(dates.map(d => D.fmtDateLong(d))).concat(['Total effectif']).join(';')];
    const plan = state.plannings[lundi] || {};
    state.collaborateurs.forEach(c => {
      const sem = plan[c.id] || [];
      let tot = 0;
      const cells = dates.map((d, i) => {
        const e = sem[i];
        if (!e) return 'Repos';
        if (R.estTravaille(e)) { tot += R.effectif(e); return R.segmentsDe(e, c).map(sg => sg.debut + '-' + sg.fin + ' ' + sg.act).join(' / '); }
        return R.TYPES[e.type] ? R.TYPES[e.type].label : e.type;
      });
      lignes.push([c.nom, R.activitePrincipale(c), c.contratH + 'h'].concat(cells).concat([D.fmtH(tot)]).join(';'));
    });
    return lignes.join('\n');
  }

  const api = { CLE, uid, etatVide, normaliser, charger, sauver, demo, parseCSV, importerBesoinsCSV, importerCollaborateursCSV, exporterPlanningCSV, dateISO };
  root.PL = Object.assign(root.PL || {}, { store: api });
  if (isNode) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
