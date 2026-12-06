'use strict';
const fs = require('fs').promises;
const path = require('path');
const got = require('got');
const cheerio = require('cheerio');
const globby = require('globby');
const AdmZip = require('adm-zip');

const pageUrl =
  'https://www.bzst.de/DE/Service/Behoerdenwegweiser/Finanzamtsuche/finanzamtsuche_node.html';
const downloadDirectory = path.join(__dirname, '..', 'data');

(async () => {
  const response = await got(pageUrl);
  const $ = cheerio.load(response.body);
  const downloadLink = $('h3:contains("GemFA XML-Export Datei")')
    .closest('a')
    .prop('href');
  const downloadUrl = new URL(downloadLink, pageUrl);

  const archive = new AdmZip(await got(downloadUrl).buffer());
  const oldExports = await globby('GemFA_*.xml', {cwd: downloadDirectory});
  await Promise.all(
    oldExports.map((file) => fs.rm(path.join(downloadDirectory, file)))
  );
  archive.extractAllTo(downloadDirectory, true);
})();
