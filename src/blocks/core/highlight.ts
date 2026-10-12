import { escapeHtml } from '../../util/misc';

// Tiny, dependency-free syntax highlighter. Display only — code never runs.

const KW: Record<string, string> = {
  python: 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield print self',
  javascript: 'break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return super switch this throw try typeof var void while with yield async await of null undefined true false',
  c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while include define uint8_t uint16_t uint32_t int32_t bool true false NULL',
  rust: 'as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while async await dyn',
  go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false',
  java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static super switch this throw throws try void volatile while true false null',
  matlab: 'break case catch classdef continue else elseif end for function global if otherwise parfor persistent return switch try while true false',
  julia: 'begin break catch const continue do else elseif end export false finally for function global if import let local macro module quote return struct true try using while',
  bash: 'if then else elif fi for while do done case esac function in return echo export local cd ls sudo',
  sql: 'select from where and or not insert into values update set delete create table drop alter join left right inner outer on group by order having limit as distinct null is in like',
  verilog: 'module endmodule input output inout wire reg always assign begin end if else case endcase posedge negedge parameter localparam integer initial',
  vhdl: 'entity architecture is begin end port signal process if then else elsif case when others in out std_logic std_logic_vector library use all of',
  gcode: 'G0 G1 G2 G3 G17 G20 G21 G28 G90 G91 M3 M5 M30 M6 F S T',
  plc: 'IF THEN ELSE ELSIF END_IF FOR TO DO END_FOR WHILE END_WHILE VAR END_VAR TRUE FALSE AND OR NOT TON TOF'
};
KW.typescript = KW.javascript + ' interface type enum implements readonly private public protected declare namespace';
KW.cpp = KW.c + ' class namespace template typename public private protected virtual new delete this using std nullptr';

const COMMENT: Record<string, RegExp> = {
  python: /#.*$/m, bash: /#.*$/m, yaml: /#.*$/m, matlab: /%.*$/m, julia: /#.*$/m, sql: /--.*$/m, vhdl: /--.*$/m, gcode: /;.*$|\(.*?\)/m
};

export function highlight(code: string, lang: string): string {
  const kw = new Set((KW[lang] ?? '').split(' '));
  const lineComment = COMMENT[lang] ?? /\/\/.*$/m;
  const re = new RegExp(
    [
      '(' + lineComment.source + ')', // 1 comment
      '(\\/\\*[\\s\\S]*?\\*\\/)', // 2 block comment
      '("(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|`(?:\\\\.|[^`\\\\])*`)', // 3 string
      '(\\b\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b)', // 4 number
      '([A-Za-z_][\\w]*)(?=\\s*\\()', // 5 call
      '([A-Za-z_][\\w]*)' // 6 word
    ].join('|'),
    'gm'
  );
  let out = '', last = 0;
  for (const m of code.matchAll(re)) {
    const i = m.index!;
    out += escapeHtml(code.slice(last, i));
    const t = escapeHtml(m[0]);
    if (m[1] || m[2]) out += `<span class="hl-c">${t}</span>`;
    else if (m[3]) out += `<span class="hl-s">${t}</span>`;
    else if (m[4]) out += `<span class="hl-n">${t}</span>`;
    else if (m[5]) out += kw.has(m[5]) ? `<span class="hl-k">${t}</span>` : `<span class="hl-f">${t}</span>`;
    else if (m[6]) out += kw.has(m[6]) ? `<span class="hl-k">${t}</span>` : t;
    else out += t;
    last = i + m[0].length;
  }
  out += escapeHtml(code.slice(last));
  return out;
}
