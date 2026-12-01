const express = require('express');
const app = express();

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.get('/api/hello', (req, res) => res.send('Hello from the app behind Nginx'));

app.listen(3000, () => console.log('App listening on port 3000'));