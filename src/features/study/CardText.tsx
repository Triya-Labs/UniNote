import { Inline, Math } from '../../editor/inline';

/** A card's side: inline markup, with $$…$$ set as display maths. */
export function CardText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\$\$[\s\S]+?\$\$)/).filter((x) => x.trim()).map((part, i) =>
        /^\$\$[\s\S]+\$\$$/.test(part)
          ? <div key={i} className="stc-math"><Math tex={part.slice(2, -2).trim()} display /></div>
          : <div key={i} className="stc-text"><Inline text={part.trim()} /></div>
      )}
    </>
  );
}
