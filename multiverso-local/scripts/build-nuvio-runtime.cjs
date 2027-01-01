const {buildSync}=require('esbuild');

buildSync({
  stdin:{contents:'export {load, contains, merge} from "cheerio/slim";',resolveDir:process.cwd()},
  bundle:true,
  alias:{domutils:require.resolve('./domutils-compat.mjs')},
  platform:'browser',
  format:'iife',
  globalName:'__nuvioHtml',
  target:'es2020',
  minify:true,
  legalComments:'inline',
  outfile:'lib/luma/generated/nuvio-html.js',
});
