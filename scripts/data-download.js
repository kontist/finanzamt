'use strict';
const fs = require('fs');
const path = require('path');
const stream = require('stream');
const {promisify} = require('util');
const got = require('got');
const cheerio = require('cheerio');
const del = require('del');
const yauzl = require('yauzl');

const pipeline = promisify(stream.pipeline);

const pageUrl =
  'https://www.bzst.de/DE/Service/Behoerdenwegweiser/Finanzamtsuche/finanzamtsuche_node.html';
const allowedHost = 'www.bzst.de';
const downloadDirectory = path.join(__dirname, '..', 'data');
const xmlFileNamePattern = /^GemFA_Export_\d{8}_\d{4}\.xml$/;
const maxArchiveSize = 50 * 1024 * 1024;
const maxXmlSize = 500 * 1024 * 1024;
const fileTypeMask = 0o170000;
const regularFileType = 0o100000;

function assertAllowedUrl(url) {
  if (
    url.protocol !== 'https:' ||
    url.hostname !== allowedHost ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    throw new Error(`Refusing to fetch ${url.href}`);
  }
}

function fetch(url, options) {
  assertAllowedUrl(url);
  return got(url, {
    ...options,
    hooks: {
      beforeRedirect: [
        (redirectOptions) => {
          assertAllowedUrl(redirectOptions.url);
        }
      ]
    }
  });
}

async function downloadArchive(url) {
  const request = fetch(url, {responseType: 'buffer'});
  let tooLarge = false;
  request.on('downloadProgress', ({transferred}) => {
    if (transferred > maxArchiveSize) {
      tooLarge = true;
      request.cancel();
    }
  });

  try {
    const {body} = await request;
    return body;
  } catch (error) {
    if (tooLarge) {
      throw new Error(`Archive is larger than ${maxArchiveSize} bytes`);
    }

    throw error;
  }
}

function readSingleEntry(zipfile) {
  return new Promise((resolve, reject) => {
    if (zipfile.entryCount !== 1) {
      reject(
        new Error(
          `Expected exactly one archive entry, found ${zipfile.entryCount}`
        )
      );
      return;
    }

    zipfile.once('entry', resolve);
    zipfile.once('error', reject);
    zipfile.readEntry();
  });
}

function assertSafeEntry(entry) {
  if (!xmlFileNamePattern.test(entry.fileName)) {
    throw new Error(`Unexpected archive entry name: ${entry.fileName}`);
  }

  const fileType = (entry.externalFileAttributes >>> 16) & fileTypeMask;
  if (fileType !== 0 && fileType !== regularFileType) {
    throw new Error(`Archive entry is not a regular file: ${entry.fileName}`);
  }

  if (entry.uncompressedSize > maxXmlSize) {
    throw new Error(`Archive entry is too large: ${entry.fileName}`);
  }
}

async function extractGemfaXml(archive, directory) {
  const zipfile = await promisify(yauzl.fromBuffer)(archive, {
    lazyEntries: true
  });
  const entry = await readSingleEntry(zipfile);
  assertSafeEntry(entry);

  const readStream = await promisify(zipfile.openReadStream.bind(zipfile))(
    entry
  );
  const target = path.join(directory, entry.fileName);
  const partial = `${target}.partial`;
  try {
    await pipeline(readStream, fs.createWriteStream(partial, {flags: 'wx'}));
  } catch (error) {
    await fs.promises.rm(partial, {force: true});
    throw error;
  }

  await del('GemFA_*.xml', {cwd: directory});
  await fs.promises.rename(partial, target);
  return entry.fileName;
}

async function main() {
  const response = await fetch(new URL(pageUrl));
  const $ = cheerio.load(response.body);
  const downloadLink = $('h3:contains("GemFA XML-Export Datei")')
    .closest('a')
    .prop('href');
  if (!downloadLink) {
    throw new Error('GemFA XML export link not found');
  }

  const downloadUrl = new URL(downloadLink, pageUrl);
  const archive = await downloadArchive(downloadUrl);
  await extractGemfaXml(archive, downloadDirectory);
}

if (require.main === module) {
  main();
}

module.exports = {assertAllowedUrl, extractGemfaXml};
