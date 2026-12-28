// What the non-distortion guarantee does and does not cover.
import { gValues, makeConfig, updateProbs } from "../shared/synthid";
import { formatProbability } from "./readings";
import { Card } from "./ui";

const PEAKED_REFERENCE_MEAN = [
  0.9003949165344238,
  0.04967997223138809,
  0.049936987459659576
];

/**
 * Makes the paper's meaning of “non-distortionary” concrete. One keyed seed
 * can radically change a distribution; averaging over fresh keyed seeds
 * recovers the model distribution. The reference means below come from the
 * checked-in 200k-trial DeepMind-reference probe in .test/xval_behaviour.py.
 */
export function QualityClaim() {
  const base = [0.9, 0.05, 0.05];
  const labels = ["likely", "rare A", "rare B"];
  const config = makeConfig("demo-key-001");
  // A context picked because its coin flips favor a rare word.
  const context = [230064008, 918804157, 913262246, 95694695];
  const ids = [501453076, 680709498, 647437707];
  const fixedContext = updateProbs(base, ids.map((id) => gValues(config, context, id)));

  return (
    <div className="grid gap-3 lg:grid-cols-[1.35fr_1fr]">
      <Card className="overflow-hidden p-0">
        <div className="border-b border-neutral-800 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">fixed context</p>
          <p className="mt-1 text-sm font-semibold">A 5% candidate can become almost certain</p>
        </div>
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full min-w-117.5 text-left text-xs">
            <thead className="text-[11px] uppercase tracking-wide text-neutral-400">
              <tr>
                <th className="pb-2 font-medium">candidate</th>
                <th className="pb-2 text-right font-medium">model</th>
                <th className="pb-2 text-right font-medium">this key + context</th>
                <th className="pb-2 text-right font-medium">mean over 200k g draws</th>
              </tr>
            </thead>
            <tbody className="font-mono text-neutral-300">
              {labels.map((label, i) => (
                <tr className="border-t border-neutral-900" key={label}>
                  <td className="py-2 font-sans text-neutral-400">{label}</td>
                  <td className="py-2 text-right">{formatProbability(base[i])}</td>
                  <td className={"py-2 text-right " + (fixedContext[i] > 0.999 ? "text-amber-300" : "text-neutral-400")}>{formatProbability(fixedContext[i])}</td>
                  <td className="py-2 text-right text-emerald-300">{formatProbability(PEAKED_REFERENCE_MEAN[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-neutral-900 px-4 py-3 text-[11px] leading-5 text-neutral-400">
          <p>
            The last column runs 200,000 independent g-value assignments through Google DeepMind's reference recurrence and averages the results.
          </p>
          <details className="mt-2 border-t border-neutral-900 pt-2">
            <summary className="cursor-pointer text-neutral-400 hover:text-neutral-200">Mathematical statement</summary>
            <div className="mt-2 border-l border-neutral-800 pl-3">
              <code className="text-emerald-300">Eᵣ[p_WM(x | c, r)] = p_LM(x | c)</code>
              <p className="mt-1">
                Here, <code>r</code> is the keyed pseudorandom seed and <code>c</code> is the token context. This does not imply <code>p_WM(x | c, r) = p_LM(x | c)</code> for a fixed <code>r</code>.
              </p>
            </div>
          </details>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <Card className="p-4">
          <p className="mb-1 text-sm font-semibold text-sky-300">It runs on every step</p>
          <p className="text-xs leading-5 text-neutral-400">
            The algorithm runs at every eligible, non-repeated context. It never measures entropy or asks whether candidates are near-ties, so a low-probability candidate already inside the top-k/top-p support can get a strong boost at a particular context.
          </p>
        </Card>
        <Card className="p-4">
          <p className="mb-1 text-sm font-semibold text-emerald-300">Ruled-out words are never brought back</p>
          <p className="text-xs leading-5 text-neutral-400">
            Every update multiplies. A token removed by top-k, top-p, or a hard constraint stays removed. Factual answers and constrained code can have a narrower post-decoding distribution, leaving less room for the watermark to move probability.
          </p>
        </Card>
        <Card className="p-4">
          <p className="mb-1 text-sm font-semibold text-amber-300">A single answer can get better or worse</p>
          <p className="text-xs leading-5 text-neutral-400">
            The shifted odds can steer the model away from a poor word or towards one. The g-values carry no information about meaning or quality, so either effect is accidental. Non-distortion only covers the average odds. Whether readers notice a difference in quality has to be tested.
          </p>
        </Card>
      </div>
    </div>
  );
}
