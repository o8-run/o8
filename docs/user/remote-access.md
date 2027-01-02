# Use oper8 from your phone or another computer

Your agents run on one computer, the host. Your phone and your other computers open it from there. You don't need an account for that, and nothing passes through a server of ours. The host has to stay awake with oper8 open.

## On your iPhone

![Three iPhone screens: an approval, a change with before and after pictures, and a bot](../../assets/o8/phones.jpg)

1. On the host, open **Settings → Sharing & access** and choose **Set up** next to **Your phone**.
2. Scan the first code with your camera. It opens [TestFlight](https://testflight.apple.com/join/kp4RQG5Q), Apple's app for test versions, where you install the app. It is called o8.
3. Choose **I have the app**. The first time, oper8 asks to open the host to your network and restarts. The window comes back by itself.
4. Put the phone on the same Wi-Fi as the host. In the app, choose **Connect to your computer** and scan the second code. If the app already knows another computer, start with **Add environment** in its settings.

The window says when your phone is connected. Your chats and projects are on it, and you can start new work from there.

The second code works once, for five minutes. Treat it like a password. To cut a phone off later, find it on the same page and revoke it.

The app also offers a sign-in for [o8 Connect](#away-from-home-with-o8-connect). You don't need it on your own network. Without it, the phone can't alert you while the app is closed.

There is no Android app to install yet. On Android, scan the second code with the camera, and oper8 opens in the browser.

## On another computer

1. On the host, in **Settings → Sharing & access**, turn on **Network access** if it is off. oper8 restarts.
2. On the same page, choose **Create link**.
3. Open the link in a browser on the other computer. If that computer has oper8 too, you can open **Settings → Environments → Add environment** and paste the link there.

## Away from home, with o8 Connect

1. On the host, open **Settings → Sharing & access** and choose **Turn on** next to **o8 Connect**. Then sign in with Google or GitHub.
2. On the phone, sign in with the same account. The host is in the list.

An account holds up to 3 computers. [What we keep](../../PRIVACY.md#o8-connect-only-if-you-turn-it-on) is a short list, and you can delete the account in the app.

## Away from home, without an account

1. Put the host and your phone on [Tailscale](https://tailscale.com), which is free for personal use.
2. On the host, open **Settings → Sharing & access**. Under **Network access**, choose the address after **Reachable at** to see the others, and choose **Set as default** next to **Tailscale IP**.
3. Choose **Set up** next to **Your phone** again and scan the second code. New links use that address too.

For an HTTPS address, turn on **Tailscale HTTPS** on that page. Your tailnet needs [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) switched on.

## Over SSH

**Add environment** also offers SSH. For that, oper8 fetches a ready-made server for the other computer from this repository's releases. The first release has the Mac app only, so SSH does not work yet.
