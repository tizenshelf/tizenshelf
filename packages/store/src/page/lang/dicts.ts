// SPDX-License-Identifier: GPL-3.0-only
// Every dictionary in one module, for where the strings are required at once (the tests, the
// phone page). The TV page never bundles this: it loads one lang-<file>.js (see i18n.ts).

import * as d_it from "./it.json";
import * as d_ar_sa from "./ar-sa.json";
import * as d_bs_BA from "./bs_BA.json";
import * as d_cat from "./cat.json";
import * as d_cs from "./cs.json";
import * as d_da from "./da.json";
import * as d_de from "./de.json";
import * as d_el from "./el.json";
import * as d_es from "./es.json";
import * as d_fi from "./fi.json";
import * as d_fr from "./fr.json";
import * as d_hr_HR from "./hr_HR.json";
import * as d_hu from "./hu.json";
import * as d_ja from "./ja.json";
import * as d_lt from "./lt.json";
import * as d_nl from "./nl.json";
import * as d_pl from "./pl.json";
import * as d_pt_br from "./pt-br.json";
import * as d_pt_pt from "./pt-pt.json";
import * as d_ru from "./ru.json";
import * as d_sr_SP from "./sr_SP.json";
import * as d_sr_SR from "./sr_SR.json";
import * as d_th from "./th.json";
import * as d_tlh_KL from "./tlh_KL.json";
import * as d_tr from "./tr.json";
import * as d_vi from "./vi.json";
import * as d_zh from "./zh.json";

export const DICTS: Record<string, Record<string, string>> = {
  it: d_it,
  "ar-sa": d_ar_sa,
  bs_BA: d_bs_BA,
  cat: d_cat,
  cs: d_cs,
  da: d_da,
  de: d_de,
  el: d_el,
  es: d_es,
  fi: d_fi,
  fr: d_fr,
  hr_HR: d_hr_HR,
  hu: d_hu,
  ja: d_ja,
  lt: d_lt,
  nl: d_nl,
  pl: d_pl,
  "pt-br": d_pt_br,
  "pt-pt": d_pt_pt,
  ru: d_ru,
  sr_SP: d_sr_SP,
  sr_SR: d_sr_SR,
  th: d_th,
  tlh_KL: d_tlh_KL,
  tr: d_tr,
  vi: d_vi,
  zh: d_zh
};
