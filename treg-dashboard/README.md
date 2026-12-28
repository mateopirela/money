# treg dashboard

Browse and run the tools in the treg catalog from your browser.

    npm start      # http://localhost:4848

It needs Node 18 or later and the `treg` CLI, signed in. There is nothing to install.
The server only accepts requests from this computer. Your treg token stays in the CLI's own config.
Set `PORT` to use another port, or `TREG_BIN` if `treg` is not in `~/.local/bin`.

To change the section names, descriptions or starter tasks, edit `CATS` at the top of `public/app.js`.
