// The production icon, as GitHub shows the oper8 app, whatever this build's channel.
import appIconUrl from "../../../../assets/o8/o8-web-apple-touch-180.png";

export function Oper8AppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
