# psn-account-id

A tiny, zero-dependency CLI that gets the PlayStation Network Account ID required by
[Chiaki](https://git.sr.ht/~thestr4ng3r/chiaki) and Chiaki-ng.

## Use

Node.js 18 or newer is required. Nothing needs to be installed globally:

```sh
npx psn-account-id
```

The CLI opens Sony's sign-in page. After signing in, copy the full URL from the
browser's address bar and paste it into the terminal. The resulting Base64 value is
the Account ID to enter in Chiaki.

If the browser cannot be opened automatically:

```sh
npx psn-account-id --no-open
```

## Security

Your username and password are entered only on PlayStation's website. The temporary
authorization code and access token are held in memory only, are sent only to Sony's
authentication service, and are never printed or saved.

## Development

```sh
npm test
node bin/psn-account-id.js --help
```

This is a JavaScript implementation of Chiaki's
[`psn-account-id.py`](https://git.sr.ht/~thestr4ng3r/chiaki/tree/master/scripts/psn-account-id.py)
OAuth flow.

## License

MIT
