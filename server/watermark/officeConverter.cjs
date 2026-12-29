'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const OFFICE_EXT_WORD = new Set(['.docx', '.doc', '.rtf', '.odt']);
const OFFICE_EXT_PPT = new Set(['.pptx', '.ppt', '.odp']);
const OFFICE_EXT_EXCEL = new Set(['.xlsx', '.xls', '.ods']);
const ALL_OFFICE_EXTS = new Set([...OFFICE_EXT_WORD, ...OFFICE_EXT_PPT, ...OFFICE_EXT_EXCEL]);

const MS_OFFICE_PATHS = {
  word: [
    'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE',
    'C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\WINWORD.EXE'
  ],
  ppt: [
    'C:\\Program Files\\Microsoft Office\\root\\Office16\\POWERPNT.EXE',
    'C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\POWERPNT.EXE'
  ],
  excel: [
    'C:\\Program Files\\Microsoft Office\\root\\Office16\\EXCEL.EXE',
    'C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\EXCEL.EXE'
  ]
};

const LIBREOFFICE_PATHS = [
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
  '/usr/bin/soffice',
  '/usr/local/bin/soffice'
];

class OfficeConversionError extends Error {
  constructor(code, message, statusCode = 422) {
    super(message);
    this.name = 'OfficeConversionError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function findFirstExisting(paths) {
  for (const p of paths) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function detectOfficeCapabilities() {
  const libreOffice = findFirstExisting(LIBREOFFICE_PATHS);
  const word = process.platform === 'win32' ? findFirstExisting(MS_OFFICE_PATHS.word) : null;
  const ppt = process.platform === 'win32' ? findFirstExisting(MS_OFFICE_PATHS.ppt) : null;
  const excel = process.platform === 'win32' ? findFirstExisting(MS_OFFICE_PATHS.excel) : null;

  return {
    available: Boolean(libreOffice || word || ppt || excel),
    libreOfficePath: libreOffice,
    wordAvailable: Boolean(word || libreOffice),
    powerPointAvailable: Boolean(ppt || libreOffice),
    excelAvailable: Boolean(excel || libreOffice)
  };
}

function psSingleQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function buildWindowsComScript(ext, inputAbsPath, outputAbsPath) {
  const inLit = psSingleQuote(inputAbsPath);
  const outLit = psSingleQuote(outputAbsPath);

  if (OFFICE_EXT_WORD.has(ext)) {
    return `
$ErrorActionPreference = 'Stop'
$word = $null
$doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $doc = $word.Documents.Open(${inLit}, $false, $true, $false)
  # 17 = wdExportFormatPDF
  $doc.ExportAsFixedFormat(${outLit}, 17)
} finally {
  if ($null -ne $doc) {
    try { $doc.Close($false) | Out-Null } catch {}
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) | Out-Null
  }
  if ($null -ne $word) {
    try { $word.Quit($false) | Out-Null } catch {}
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
  }
}
`;
  }

  if (OFFICE_EXT_PPT.has(ext)) {
    return `
$ErrorActionPreference = 'Stop'
$ppt = $null
$pres = $null
try {
  $ppt = New-Object -ComObject PowerPoint.Application
  $pres = $ppt.Presentations.Open(${inLit}, $true, $false, $false)
  # 32 = ppSaveAsPDF
  $pres.SaveAs(${outLit}, 32)
} finally {
  if ($null -ne $pres) {
    try { $pres.Close() | Out-Null } catch {}
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) | Out-Null
  }
  if ($null -ne $ppt) {
    try { $ppt.Quit() | Out-Null } catch {}
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null
  }
}
`;
  }

  if (OFFICE_EXT_EXCEL.has(ext)) {
    return `
$ErrorActionPreference = 'Stop'
$excel = $null
$wb = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $wb = $excel.Workbooks.Open(${inLit}, 0, $true)
  # 0 = xlTypePDF
  $wb.ExportAsFixedFormat(0, ${outLit})
} finally {
  if ($null -ne $wb) {
    try { $wb.Close($false) | Out-Null } catch {}
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) | Out-Null
  }
  if ($null -ne $excel) {
    try { $excel.Quit() | Out-Null } catch {}
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel) | Out-Null
  }
}
`;
  }

  throw new OfficeConversionError('UNSUPPORTED_FILE_TYPE', `Ekstensi Office tidak didukung: ${ext}`);
}

function convertViaLibreOffice(sofficePath, inputAbsPath, outputAbsPath, timeoutMs) {
  const outDir = path.dirname(outputAbsPath);
  const expectedName = `${path.basename(inputAbsPath, path.extname(inputAbsPath))}.pdf`;
  const emittedPath = path.join(outDir, expectedName);

  return new Promise((resolve, reject) => {
    execFile(
      sofficePath,
      ['--headless', '--convert-to', 'pdf', '--outdir', outDir, inputAbsPath],
      { shell: false, timeout: timeoutMs, windowsHide: true },
      (err, _stdout, stderr) => {
        if (err) {
          reject(
            new OfficeConversionError(
              'OFFICE_CONVERSION_FAILED',
              `Gagal konversi Office via LibreOffice: ${stderr || err.message}`,
              500
            )
          );
          return;
        }
        if (!fs.existsSync(emittedPath)) {
          reject(new OfficeConversionError('OFFICE_CONVERSION_FAILED', 'Output PDF LibreOffice tidak ditemukan.', 500));
          return;
        }
        if (path.resolve(emittedPath) !== path.resolve(outputAbsPath)) {
          if (fs.existsSync(outputAbsPath)) fs.rmSync(outputAbsPath, { force: true });
          fs.renameSync(emittedPath, outputAbsPath);
        }
        resolve(outputAbsPath);
      }
    );
  });
}

function convertOfficeToPdf(inputAbsPath, outputAbsPath, timeoutMs = 45000) {
  const ext = path.extname(inputAbsPath).toLowerCase();
  if (!ALL_OFFICE_EXTS.has(ext)) {
    throw new OfficeConversionError('UNSUPPORTED_FILE_TYPE', `Format file tidak didukung untuk konversi Office: ${ext}`);
  }

  const caps = detectOfficeCapabilities();
  if (!caps.available) {
    throw new OfficeConversionError(
      'OFFICE_CONVERTER_UNAVAILABLE',
      'Konverter Microsoft Office / LibreOffice tidak ditemukan di laptop ini. Export file ke PDF lalu unggah kembali.',
      422
    );
  }

  if (caps.libreOfficePath) {
    return convertViaLibreOffice(caps.libreOfficePath, inputAbsPath, outputAbsPath, timeoutMs);
  }

  const psScript = buildWindowsComScript(ext, inputAbsPath, outputAbsPath);
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { shell: false, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
      (err, _stdout, stderr) => {
        if (err) {
          reject(
            new OfficeConversionError(
              err.killed ? 'PROCESSING_TIMEOUT' : 'OFFICE_CONVERSION_FAILED',
              err.killed
                ? `Konversi Office melebihi batas waktu ${timeoutMs} ms.`
                : `Gagal mengonversi dokumen Office ke PDF: ${String(stderr || err.message).trim().slice(0, 240)}`,
              err.killed ? 504 : 500
            )
          );
          return;
        }
        if (!fs.existsSync(outputAbsPath) || fs.statSync(outputAbsPath).size === 0) {
          reject(new OfficeConversionError('OFFICE_CONVERSION_FAILED', 'File PDF hasil konversi Office kosong.', 500));
          return;
        }
        resolve(outputAbsPath);
      }
    );
  });
}

module.exports = {
  ALL_OFFICE_EXTS,
  OfficeConversionError,
  detectOfficeCapabilities,
  convertOfficeToPdf
};
