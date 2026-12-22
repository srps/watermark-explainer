// The model's tokenizer. The detector needs this and the key, and nothing
// else from the model.
import { Tokenizer } from "@huggingface/tokenizers";

export interface Piece {
  id: number;
  /** The characters this token adds to the text, including leading space. */
  text: string;
}

export class ModelTokenizer {
  private readonly tokenizer: Tokenizer;

  constructor(tokenizerJson: object) {
    this.tokenizer = new Tokenizer(tokenizerJson, {});
  }

  encode(text: string): Piece[] {
    if (!text) return [];
    const { ids } = this.tokenizer.encode(text, { add_special_tokens: false });
    return ids.map((id) => ({ id, text: this.decode([id]) }));
  }

  /** The exact text of a token sequence. Characters split over several tokens
   * only come out right when those tokens are decoded together. */
  decode(ids: number[]): string {
    return this.tokenizer.decode(ids, { skip_special_tokens: false, clean_up_tokenization_spaces: false });
  }

  /** A user message in the chat format the model was trained on. */
  chatPrompt(message: string): number[] {
    const { ids } = this.tokenizer.encode(
      `<|startoftext|><|im_start|>user\n${message}<|im_end|>\n<|im_start|>assistant\n`,
      { add_special_tokens: false }
    );
    return ids;
  }
}
