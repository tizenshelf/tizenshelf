// Hands the Tizen web service module to page.js (an external file: inline scripts do not run on a debug launch).
import * as service from "wrt:service";
window.__TIZENSHELF_UPDATER_WRT_SERVICE__ = service;
