'use strict';
const assert = require('assert');
const finanzamt = require('.');

it('returns information about the Finanzamt Prenzlauer Berg', () => {
  assert.deepStrictEqual(finanzamt('1131'), {
    buFaNr: '1131',
    name: 'Prenzlauer Berg',
    hausanschrift: {
      strasse: 'Storkower Straße',
      hausNr: '134',
      plz: '10407',
      ort: 'Berlin'
    },
    tel: '030 9024-28 0',
    url: 'http://www.berlin.de/sen/finanzen'
  });
});

it('returns information when steuernummer is given', () => {
  assert.strictEqual(finanzamt('1121081508150').name, 'Tempelhof');
});

it('returns no hausanschrift.hausNr property if there is none', () => {
  assert(
    !Object.prototype.hasOwnProperty.call(
      finanzamt('1020').hausanschrift,
      'hausNr'
    )
  );
});

it('returns no hausanschrift.hausNrZusatz property if there is none', () => {
  assert(
    !Object.prototype.hasOwnProperty.call(
      finanzamt('1010').hausanschrift,
      'hausNrZusatz'
    )
  );
});

it('returns no fax property if there is none', () => {
  assert(!Object.prototype.hasOwnProperty.call(finanzamt('1115'), 'fax'));
});

it('returns no mail property if there is none', () => {
  assert(!Object.prototype.hasOwnProperty.call(finanzamt('2801'), 'mail'));
});

it('returns no url property if there is none', () => {
  assert(!Object.prototype.hasOwnProperty.call(finanzamt('2111'), 'url'));
});

it('returns undefined if Finanzamt can’t be found', () => {
  assert.strictEqual(finanzamt('0000'), undefined);
});

it('throws an error if bundesfinanzamtsnummer is not 4 characters long', () => {
  assert.throws(() => finanzamt('1'), {
    name: 'TypeError',
    message:
      '`bundesfinanzamtsnummer` or `steuernummer` must be 4 or 13 characters long respectively'
  });
});

it('throws an error if steuernummer is not 13 characters long', () => {
  assert.throws(() => finanzamt('21/815/08150'), {
    name: 'TypeError',
    message:
      '`bundesfinanzamtsnummer` or `steuernummer` must be 4 or 13 characters long respectively'
  });
});

it('throws an error if input is not a string', () => {
  assert.throws(() => finanzamt(1131), {
    name: 'TypeError',
    message: '`bundesfinanzamtsnummer` or `steuernummer` must be a string'
  });
});

describe('data download', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const {
    assertAllowedUrl,
    extractGemfaXml
  } = require('./scripts/data-download.js');

  const xmlName = 'GemFA_Export_20260101_0000.xml';
  const convertScript = path.join(__dirname, 'scripts', 'data-convert.js');

  const crcTable = Array.from({length: 256}, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    }

    return c >>> 0;
  });

  const crc32 = (buffer) => {
    let crc = 0xff_ff_ff_ff;
    for (const byte of buffer) {
      crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }

    return (crc ^ 0xff_ff_ff_ff) >>> 0;
  };

  const createZip = (entries) => {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const {name, content, mode = 0o100644, size} of entries) {
      const nameBuffer = Buffer.from(name);
      const data = Buffer.from(content);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04_03_4b_50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt32LE(crc32(data), 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(size ?? data.length, 22);
      local.writeUInt16LE(nameBuffer.length, 26);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02_01_4b_50, 0);
      central.writeUInt16LE(0x03_1e, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt32LE(crc32(data), 16);
      central.writeUInt32LE(data.length, 20);
      central.writeUInt32LE(size ?? data.length, 24);
      central.writeUInt16LE(nameBuffer.length, 28);
      central.writeUInt32LE((mode << 16) >>> 0, 38);
      central.writeUInt32LE(offset, 42);
      localParts.push(local, nameBuffer, data);
      centralParts.push(central, nameBuffer);
      offset += local.length + nameBuffer.length + data.length;
    }

    const centralDirectory = Buffer.concat(centralParts);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06_05_4b_50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralDirectory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...localParts, centralDirectory, end]);
  };

  const createHardLinkTar = () => {
    const header = Buffer.alloc(512);
    header.write(xmlName, 0);
    header.write('1', 156);
    header.write(convertScript, 157);
    header.write('ustar', 257);
    return Buffer.concat([header, Buffer.alloc(1024)]);
  };

  let directory;
  let convertScriptBefore;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'finanzamt-'));
    convertScriptBefore = fs.readFileSync(convertScript);
  });

  afterEach(() => {
    fs.rmSync(directory, {recursive: true, force: true});
    assert.deepStrictEqual(fs.readFileSync(convertScript), convertScriptBefore);
  });

  it('extracts the single GemFA XML file', async () => {
    fs.writeFileSync(
      path.join(directory, 'GemFA_Export_20250101_0000.xml'),
      ''
    );
    const archive = createZip([{name: xmlName, content: '<GemfaExport/>'}]);
    assert.strictEqual(await extractGemfaXml(archive, directory), xmlName);
    assert.deepStrictEqual(fs.readdirSync(directory), [xmlName]);
    assert.strictEqual(
      fs.readFileSync(path.join(directory, xmlName), 'utf8'),
      '<GemfaExport/>'
    );
  });

  it('keeps the previous XML file when extraction fails', async () => {
    const previous = 'GemFA_Export_20250101_0000.xml';
    fs.writeFileSync(path.join(directory, previous), 'old');
    const archive = createZip([{name: xmlName, content: 'x', size: 10}]);
    await assert.rejects(extractGemfaXml(archive, directory));
    assert.deepStrictEqual(fs.readdirSync(directory), [previous]);
  });

  it('rejects symbolic link entries', async () => {
    const archive = createZip([
      {name: xmlName, content: convertScript, mode: 0o120777}
    ]);
    await assert.rejects(extractGemfaXml(archive, directory), /regular file/);
    assert.deepStrictEqual(fs.readdirSync(directory), []);
  });

  it('rejects unexpected entry names', async () => {
    for (const name of [
      '../GemFA_Export_20260101_0000.xml',
      'data/GemFA_Export_20260101_0000.xml',
      'GemFA_Export_20260101_0000.xml/',
      'data-convert.js'
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await assert.rejects(
        extractGemfaXml(createZip([{name, content: 'x'}]), directory),
        /Unexpected archive entry name|invalid relative path/
      );
    }

    assert.deepStrictEqual(fs.readdirSync(directory), []);
  });

  it('rejects archives with more than one entry', async () => {
    const archive = createZip([
      {name: xmlName, content: 'x'},
      {name: 'GemFA_Export_20260101_0001.xml', content: 'y'}
    ]);
    await assert.rejects(extractGemfaXml(archive, directory), /exactly one/);
    assert.deepStrictEqual(fs.readdirSync(directory), []);
  });

  it('rejects tar archives with hard link entries', async () => {
    await assert.rejects(extractGemfaXml(createHardLinkTar(), directory));
    assert.deepStrictEqual(fs.readdirSync(directory), []);
  });

  it('only allows https URLs on the BZSt host', () => {
    assertAllowedUrl(
      new URL('https://www.bzst.de/SharedDocs/Downloads/DE/GemFA/export.zip')
    );
    for (const url of [
      'http://www.bzst.de/export.zip',
      'https://evil.example/export.zip',
      'https://www.bzst.de.evil.example/export.zip',
      'https://www.bzst.de:8443/export.zip',
      'https://user@www.bzst.de/export.zip',
      'file:///etc/passwd'
    ]) {
      assert.throws(() => assertAllowedUrl(new URL(url)), /Refusing/);
    }
  });
});
