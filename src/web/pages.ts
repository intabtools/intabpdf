// Central route metadata, brand/entity JSON-LD, Open Graph, Twitter cards, and hreflang definitions.
import { getAvailableTools } from '../tools/registry';
import { PUBLIC_EDITOR_ENABLED } from '../config/features';
import { CONTENT_PAGES } from './contentPages';

// Strict allow-list for canonical production origins. Never derive canonicals from request hosts
// or untrusted values, and never associate unverified third-party intabtools.com.
export const LEGACY_ORIGIN = 'https://intabpdf.pages.dev';
export const MIGRATED_ORIGIN = 'https://pdf.intabtools.in';
export const PARENT_ORG_URL = 'https://intabtools.in/';

export function resolveSiteOrigin(candidate?: string): string {
  return candidate === MIGRATED_ORIGIN ? MIGRATED_ORIGIN : LEGACY_ORIGIN;
}

// Canonical public origin. Set VITE_SITE_ORIGIN=https://pdf.intabtools.in during approved migration.
export const origin = resolveSiteOrigin(
  typeof import.meta !== 'undefined' ? import.meta.env?.VITE_SITE_ORIGIN : undefined,
);

const product = {
  name: 'InTabPDF',
  alternateName: ['InTab PDF', 'In Tab PDF', 'In-Tab PDF'],
};
// Keep the publisher independent of the product app. Emit verified PARENT_ORG_URL on migrated origin.
// Never associate unverified third-party intabtools.com.
const organization = {
  '@type': 'Organization',
  '@id': origin + '/#publisher',
  name: 'InTab Tools',
  alternateName: ['InTabTools', 'In Tab Tools'],
  ...(origin === MIGRATED_ORIGIN ? { url: PARENT_ORG_URL } : {}),
  sameAs: ['https://github.com/intabtools'],
};
const publisher = { '@id': organization['@id'] };

export type PageCopy = {
  title?: string;
  heading: string;
  description: string;
  hint?: string;
  breadcrumb?: string;
  alternates?: { hreflang: string; path: string }[];
};

export const editorCopy: PageCopy = {
  title: 'Free PDF Editor Without Uploading – Add Text, Shapes & Images',
  heading: 'PDF Editor',
  breadcrumb: 'PDF Editor',
  description:
    'Add text boxes with optional outlines, shapes, arrows, drawings, signatures, and cropped images to a PDF locally in your browser. Zero uploads, no watermark, up to 16 MiB and 50 pages. Overlay editing only.',
};

export const toolCopy: Record<string, PageCopy> = {
  compress: {
    title: 'Compress PDF to a target size in KB or MB – No upload',
    heading: 'Compress PDF',
    hint: 'Set a size target (100 KB, 200 KB, 500 KB, 1 MB or custom). Keep text or convert pages to images.',
    description:
      'Reduce PDF file size locally on your device. Target 50 KB, 100 KB, 200 KB, 500 KB or MB limits without uploading. Preserve text or use image-only mode. Some files may exceed the target.',
  },
  merge: {
    title: 'Merge PDF files offline without uploading',
    heading: 'Merge PDF files',
    hint: 'Combine several PDFs into one. Arrange the files in reading order.',
    description:
      'Combine PDF files free in your browser. Arrange documents in order, keep bookmarks or add page numbers, and save one PDF with zero uploads, accounts, or ads.',
  },
  split: {
    title: 'Split PDF files and extract pages without uploading',
    heading: 'Split PDF',
    hint: 'Choose page ranges or make a separate PDF for each page.',
    description:
      'Split a PDF into individual pages or extract chapters by range locally. Download a ZIP of separate PDFs without uploading documents to a server.',
  },
  reorder: {
    title: 'Rearrange and reorder PDF pages locally',
    heading: 'Reorder PDF pages',
    hint: 'Move pages into reading order or reverse the whole document.',
    description:
      'Rearrange PDF pages with thumbnails or reverse the entire document. Fix out-of-order scans and save a new PDF directly on your device.',
  },
  rotate: {
    title: 'Rotate PDF pages permanently without uploading',
    heading: 'Rotate PDF pages',
    hint: 'Turn all pages or select a range to correct sideways scans.',
    description:
      'Rotate selected pages or entire PDFs clockwise or counterclockwise. Fix sideways or upside-down scans in multiple files locally with zero uploads.',
  },
  'combine-pages': {
    title: 'Combine PDF pages onto fewer printable sheets locally',
    heading: 'Combine Pages',
    hint: 'Arrange pages or cropped regions from one PDF on printable sheets.',
    description: 'Combine full PDF pages and cropped notes on fewer sheets. Preview Compact or Grid layouts and save locally without uploading.',
  },
  crop: {
    title: 'Crop PDF pages locally and trim margins without uploading',
    heading: 'Crop PDF',
    hint: 'Drag the edges or enter precise margins for one or more pages.',
    description:
      'Crop PDF pages in your browser. Trim margins, keep half a page or preserve the paper size. Save a new PDF without uploading your file.',
  },
  'remove-pages': {
    title: 'Delete and remove pages from a PDF locally',
    heading: 'Remove PDF pages',
    hint: 'Select unwanted pages and save the remaining pages as a copy.',
    description:
      'Delete blank, duplicate, or unwanted pages from a PDF on your device. Choose pages manually and save a trimmed copy without uploading your document.',
  },
  'images-to-pdf': {
    title: 'JPG to PDF – Combine JPG, PNG and WebP images locally',
    heading: 'Images to PDF',
    hint: 'Arrange JPG, PNG or WebP images in the order you want.',
    description:
      'Convert JPG, PNG, and WebP photos to a single PDF in your browser. Arrange scans, rotate or crop edges, and choose A4 or original dimensions with zero uploads.',
  },
  'text-to-pdf': {
    title: 'Convert plain text or TXT files to PDF locally',
    heading: 'Text to PDF',
    description:
      'Turn plain text or a TXT file into a PDF on your device. Adjust page size, font, monospace style, and margins for notes, code, or logs.',
  },
  'pdf-to-images': {
    title: 'PDF to JPG or PNG – Convert pages to images locally',
    heading: 'PDF to images',
    hint: 'Choose pages to export as PNG or JPEG images.',
    description:
      'Convert PDF pages to JPG or PNG on your device. Pick page ranges and resolution, then download a single image or ZIP without uploading your file.',
  },
  protect: {
    title: 'Password protect and encrypt PDF without uploading',
    heading: 'Password protect PDF',
    hint: 'Choose a password to protect a new copy. Keep it somewhere safe.',
    description:
      'Encrypt a PDF with a password locally on your device. Protect sensitive IDs, statements, and certificates without sending your file or password to a server.',
  },
  unlock: {
    title: 'Unlock PDF with your password without uploading',
    heading: 'Unlock PDF',
    hint: 'Enter a password you know to save an unlocked copy.',
    description:
      'Remove password protection from an authorized PDF (such as a bank statement or e-Aadhaar) using its known password. Zero uploads to any server.',
  },
  sign: {
    title: 'Sign a PDF – Draw, type or add a signature locally',
    heading: 'Sign PDF',
    hint: 'Draw, type or add an image of your signature to a page.',
    description:
      'Add a visible signature to a PDF in your browser. Draw, type, or import a signature image and position it locally. No account or watermark. No certificate signing.',
  },
  'extract-text': {
    title: 'Extract text from PDF and save as TXT locally',
    heading: 'Extract text from PDF',
    hint: 'Copy existing text. Image-only scans need OCR first.',
    description:
      'Extract selectable PDF text to copy or save as TXT on your device. Works with existing text layers; image-only scans require separate OCR.',
  },
};

export function publicPages() {
  const pages = new Map<string, PageCopy>([
    [
      '/',
      {
        title: 'Free PDF tools without uploads – Privacy-first & open source',
        heading: 'Free PDF tools without uploads',
        description:
          'Merge, split, compress to KB/MB, sign, protect, and convert PDFs free in your browser. InTabPDF by InTab Tools runs on your device. No uploads, ads, or sign-up.',
      },
    ],
    [
      '/about',
      {
        heading: 'About InTab Tools and document privacy',
        breadcrumb: 'About',
        description:
          'Explore InTabPDF privacy guarantees, DevTools zero-upload verification, the offline PDF reader for Windows, Linux and Android, and the Android PDF scanner.',
      },
    ],
  ]);
  for (const tool of getAvailableTools()) {
    const copy = toolCopy[tool.id];
    if (!copy) throw new Error(`Missing public page for ${tool.id}`);
    pages.set('/tool/' + tool.id, copy);
  }
  for (const [path, spec] of Object.entries(CONTENT_PAGES)) {
    pages.set(path, {
      title: spec.title,
      heading: spec.heading,
      breadcrumb: spec.breadcrumbLabel,
      description: spec.description,
    });
  }
  if (PUBLIC_EDITOR_ENABLED) {
    pages.set('/editor', editorCopy);
  }
  return pages;
}

export function metadata(path: string, page: PageCopy) {
  const url = origin + path;
  const title = (page.title ?? page.heading) + ' | ' + product.name;
  const socialImage = origin + '/social-card.png';
  const name = {
    description: page.description,
    'twitter:card': 'summary_large_image',
    'twitter:title': title,
    'twitter:description': page.description,
    'twitter:image': socialImage,
    'twitter:image:alt': 'InTabPDF by InTab Tools — free privacy-first PDF tools',
  };
  const property = {
    'og:type': 'website',
    'og:site_name': product.name,
    'og:url': url,
    'og:title': title,
    'og:description': page.description,
    'og:image': socialImage,
    'og:image:type': 'image/png',
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': 'InTabPDF by InTab Tools — free privacy-first PDF tools',
  };
  const graph: object[] = [
    { '@type': 'WebPage', url, name: title, description: page.description, publisher },
  ];
  if (path === '/') {
    const features = getAvailableTools().map((tool) => toolCopy[tool.id].heading);
    if (PUBLIC_EDITOR_ENABLED) features.push(editorCopy.heading);
    graph.push(
      { '@type': 'WebSite', '@id': origin + '/#website', ...product, url, publisher },
      {
        '@type': 'WebApplication',
        '@id': origin + '/#application',
        ...product,
        url,
        publisher,
        applicationCategory: 'UtilityApplication',
        operatingSystem: 'Web browser',
        isAccessibleForFree: true,
        license: 'https://opensource.org/licenses/MIT',
        sameAs: ['https://github.com/intabtools/intabpdf'],
        featureList: features,
      }
    );
  } else {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'All tools', item: origin + '/' },
        {
          '@type': 'ListItem',
          position: 2,
          name: page.breadcrumb ?? (path === '/about' ? 'About' : page.heading),
          item: url,
        },
      ],
    });
    if (path === '/download') {
      graph.push(
        {
          '@type': 'SoftwareApplication',
          '@id': origin + '/#desktop-app',
          ...product,
          url,
          publisher,
          applicationCategory: 'UtilityApplication',
          operatingSystem: 'Windows, Linux',
          isAccessibleForFree: true,
          license: 'https://opensource.org/licenses/MIT',
          downloadUrl: 'https://github.com/intabtools/intabpdf/releases',
        },
        {
          '@type': 'SoftwareApplication',
          '@id': origin + '/#android-app',
          ...product,
          url,
          publisher,
          applicationCategory: 'UtilityApplication',
          operatingSystem: 'Android',
          isAccessibleForFree: true,
          license: 'https://opensource.org/licenses/MIT',
          downloadUrl: 'https://github.com/intabtools/intabpdf/releases',
        }
      );
    }
  }
  graph.push(organization);
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll(
    '<',
    '\\u003c'
  );
  const alternates = page.alternates?.map((a) => ({ hreflang: a.hreflang, href: origin + a.path })) ?? [];
  return { title, url, name, property, json, alternates };
}

// Only committed router locations reach this function. Ignore queries, fragments and document state.
export function updateHead(path: string) {
  const page = publicPages().get(path);
  if (!page) return;
  const { title, url, name, property, json, alternates } = metadata(path, page);
  document.title = title;
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', url);
  for (const [attribute, tags] of Object.entries({ name, property })) {
    for (const [key, value] of Object.entries(tags)) {
      document.querySelector(`meta[${attribute}="${key}"]`)?.setAttribute('content', value);
    }
  }
  document.querySelectorAll('link[rel="alternate"][hreflang]').forEach((el) => el.remove());
  for (const alt of alternates) {
    const link = document.createElement('link');
    link.rel = 'alternate';
    link.hreflang = alt.hreflang;
    link.href = alt.href;
    document.head.appendChild(link);
  }
  const schema = document.querySelector('script[type="application/ld+json"]');
  if (schema) schema.textContent = json;
}
