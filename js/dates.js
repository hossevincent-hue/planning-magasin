/* Outils de dates et d'horaires (sans dépendance). */
(function (root) {
  'use strict';

  const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
  const JOURS_COURTS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

  function pad(n) { return String(n).padStart(2, '0'); }

  /** Date -> "AAAA-MM-JJ" (heure locale). */
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /** "AAAA-MM-JJ" -> Date à midi (évite les soucis de changement d'heure). */
  function parse(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); }

  function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); }

  /** Lundi de la semaine contenant la date. */
  function monday(s) { const d = parse(s); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return iso(d); }

  /** 0 = lundi ... 6 = dimanche */
  function weekday(s) { return (parse(s).getDay() + 6) % 7; }

  function weekDates(mondayIso) { return [0, 1, 2, 3, 4, 5, 6].map(i => addDays(mondayIso, i)); }

  /** Numéro de semaine ISO. */
  function isoWeek(s) {
    const d = parse(s);
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil(((t - y0) / 86400000 + 1) / 7);
  }

  function quarter(s) { return Math.floor((parse(s).getMonth()) / 3) + 1; }

  /** "HH:MM" -> minutes */
  function toMin(h) { if (h == null || h === '') return null; const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); }
  /** minutes -> "HH:MM" */
  function toHHMM(m) { if (m == null) return ''; m = Math.round(m); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  /** minutes -> "7h30" */
  function fmtH(m) {
    if (m == null || isNaN(m)) return '–';
    const neg = m < 0; m = Math.abs(Math.round(m));
    const h = Math.floor(m / 60), mm = m % 60;
    return (neg ? '-' : '') + h + 'h' + (mm ? pad(mm) : '');
  }
  function fmtDate(s) { const d = parse(s); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1); }
  function fmtDateLong(s) { const d = parse(s); return JOURS[weekday(s)] + ' ' + pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); }

  /** Jours fériés français (métropole) pour une année. */
  function joursFeries(year) {
    // Calcul de Pâques (algorithme de Meeus)
    const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    const paques = iso(new Date(year, month - 1, day, 12));
    return {
      [year + '-01-01']: "Jour de l'an",
      [addDays(paques, 1)]: 'Lundi de Pâques',
      [year + '-05-01']: 'Fête du travail',
      [year + '-05-08']: 'Victoire 1945',
      [addDays(paques, 39)]: 'Ascension',
      [addDays(paques, 50)]: 'Lundi de Pentecôte',
      [year + '-07-14']: 'Fête nationale',
      [year + '-08-15']: 'Assomption',
      [year + '-11-01']: 'Toussaint',
      [year + '-11-11']: 'Armistice',
      [year + '-12-25']: 'Noël'
    };
  }

  const api = { JOURS, JOURS_COURTS, iso, parse, addDays, monday, weekday, weekDates, isoWeek, quarter, toMin, toHHMM, fmtH, fmtDate, fmtDateLong, joursFeries };
  root.PL = Object.assign(root.PL || {}, { dates: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
