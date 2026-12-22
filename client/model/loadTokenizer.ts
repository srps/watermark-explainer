import { ModelTokenizer } from "../../shared/tokenizer.ts";

let loading: Promise<ModelTokenizer> | null = null;

/** The tokenizer on its own, about 160 KB compressed. Detection needs no model. */
export function loadTokenizer(): Promise<ModelTokenizer> {
  loading ??= fetch("/model/tokenizer.json")
    .then((response) => {
      if (!response.ok) throw new Error(`tokenizer: HTTP ${response.status}`);
      return response.json();
    })
    .then((json: object) => new ModelTokenizer(json))
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}
