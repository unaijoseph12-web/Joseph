const fs = require('fs');
const path = require('path');
const Babel = require('@babel/standalone');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const vendor = path.join(dist, 'vendor');

function replaceExactlyOnce(source, pattern, replacement, label) {
  const matches = source.match(pattern) || [];
  if (matches.length !== 1) {
    throw new Error(label + ': expected exactly one match, found ' + matches.length);
  }
  return source.replace(pattern, replacement);
}

async function main() {
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(vendor, { recursive: true });

  let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  const babelScriptPattern = /<script\b(?=[^>]*\btype=["']text\/babel["'])[^>]*>([\s\S]*?)<\/script>/i;
  const babelMatches = [...html.matchAll(new RegExp(babelScriptPattern.source, 'gi'))];
  if (babelMatches.length !== 1) {
    throw new Error('Expected one inline JSX application script, found ' + babelMatches.length);
  }

  const jsx = babelMatches[0][1];
  const compiled = Babel.transform(jsx, {
    presets: [
      ['env', { targets: { browsers: ['defaults', 'not IE 11'] } }],
      ['react', { runtime: 'classic' }]
    ],
    sourceType: 'script',
    comments: false,
    compact: true,
    minified: true
  }).code;
  const originalBabelTag = babelMatches[0][0];
  const originalBabelIndex = babelMatches[0].index;
  html = html.slice(0, originalBabelIndex) + '<script>\n' + compiled + '\n</script>' + html.slice(originalBabelIndex + originalBabelTag.length);

  const babelCdnPattern = /<script\b(?=[^>]*src=["'][^"']*babel-standalone\/7\.28\.4\/babel\.min\.js["'])[^>]*><\/script>/i;
  html = replaceExactlyOnce(html, babelCdnPattern, '', 'Babel CDN script');

  const scriptReplacements = [
    {
      pattern: /<script\b(?=[^>]*src=["'][^"']*react\/18\.2\.0\/umd\/react\.production\.min\.js["'])[^>]*><\/script>/i,
      replacement: '<script src="./vendor/react.production.min.js"></script>',
      label: 'React CDN script'
    },
    {
      pattern: /<script\b(?=[^>]*src=["'][^"']*react-dom\/18\.2\.0\/umd\/react-dom\.production\.min\.js["'])[^>]*><\/script>/i,
      replacement: '<script src="./vendor/react-dom.production.min.js"></script>',
      label: 'ReactDOM CDN script'
    },
    {
      pattern: /<script\b(?=[^>]*src=["'][^"']*supabase-js@2\.57\.4\/dist\/umd\/supabase\.js["'])[^>]*><\/script>/i,
      replacement: '<script src="./vendor/supabase.js"></script>',
      label: 'Supabase CDN script'
    }
  ];
  for (const item of scriptReplacements) {
    html = replaceExactlyOnce(html, item.pattern, item.replacement, item.label);
  }

  const remainingExternalScripts = html.match(/<script\b[^>]*\bsrc=["'][^"']*(?:cdnjs\.cloudflare\.com|unpkg\.com|cdn\.jsdelivr\.net)[^"']*["'][^>]*>/gi) || [];
  const remainingBabelScripts = html.match(/<script\b[^>]*\btype=["']text\/babel["'][^>]*>/gi) || [];
  if (remainingExternalScripts.length || remainingBabelScripts.length) {
    throw new Error('A runtime CDN or uncompiled JSX script remains: ' + remainingExternalScripts.concat(remainingBabelScripts).join(' | '));
  }

  fs.writeFileSync(path.join(dist, 'index.html'), html);
  fs.copyFileSync(path.join(root, 'manifest.webmanifest'), path.join(dist, 'manifest.webmanifest'));
  fs.copyFileSync(path.join(root, 'sw.js'), path.join(dist, 'sw.js'));
  fs.copyFileSync(path.join(root, 'icon.svg'), path.join(dist, 'icon.svg'));
  if (fs.existsSync(path.join(root, '.nojekyll'))) {
    fs.copyFileSync(path.join(root, '.nojekyll'), path.join(dist, '.nojekyll'));
  }

  fs.copyFileSync(path.join(root, 'node_modules/react/umd/react.production.min.js'), path.join(vendor, 'react.production.min.js'));
  fs.copyFileSync(path.join(root, 'node_modules/react-dom/umd/react-dom.production.min.js'), path.join(vendor, 'react-dom.production.min.js'));
  fs.copyFileSync(path.join(root, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js'), path.join(vendor, 'supabase.js'));

  const required = [
    'index.html', 'manifest.webmanifest', 'sw.js', 'icon.svg',
    'vendor/react.production.min.js', 'vendor/react-dom.production.min.js', 'vendor/supabase.js'
  ];
  for (const file of required) {
    const target = path.join(dist, file);
    if (!fs.existsSync(target) || fs.statSync(target).size === 0) {
      throw new Error('Build output is missing: ' + file);
    }
  }
  console.log('RWANDA JUSTICE production build passed. JSX is precompiled and core libraries are local.');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
