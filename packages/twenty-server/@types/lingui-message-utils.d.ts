// @lingui/message-utils 5.x exposes types only through an exports map, which
// moduleResolution "node" cannot read.
declare module '@lingui/message-utils/compileMessage' {
  export type CompiledMessage = Array<
    string | [name: string, type?: string, format?: unknown]
  >;

  export function compileMessage(
    message: string,
    mapText?: (value: string) => string,
  ): CompiledMessage;
}
