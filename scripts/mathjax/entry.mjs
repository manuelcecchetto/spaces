// What seed/math.js uses of MathJax 3: TeX in, SVG out, with every glyph as a path (`fontCache: "none"`), so
// the window draws it with no font. Bundled by build.sh into seed/lib/mathjax.js.
import { mathjax } from "mathjax-full/ts/mathjax.ts";
import { TeX } from "mathjax-full/ts/input/tex.ts";
import { SVG } from "mathjax-full/ts/output/svg.ts";
import { liteAdaptor } from "mathjax-full/ts/adaptors/liteAdaptor.ts";
import { RegisterHTMLHandler } from "mathjax-full/ts/handlers/html.ts";
import { AllPackages } from "mathjax-full/ts/input/tex/AllPackages.ts";

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
// Without `noerrors` and `noundefined` a mistake throws instead of being drawn as red text, which has no font here.
const packages = AllPackages.filter((name) => name !== "noerrors" && name !== "noundefined");
const tex = new TeX({ packages, formatError: (_jax, error) => { throw error; } });
const doc = mathjax.document("", { InputJax: tex, OutputJax: new SVG({ fontCache: "none" }) });

/** The SVG of a TeX formula, as text. Throws with TeX's message when it cannot be read. */
export function texToSvg(source, display) {
  return adaptor.innerHTML(doc.convert(source, { display }));
}
