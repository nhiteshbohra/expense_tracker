'use strict';
require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  Events, MessageFlags
} = require('discord.js');

const db     = require('./db');
const parser = require('./parser');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname)); // serves index.html

// ── SSE — Server-Sent Events ──────────────────────────────────────────────────
const clients = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(msg); } catch (e) { clients.delete(res); }
  }
}

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.flushHeaders();

  const hb = setInterval(() => {
    try { res.write(': heartbeat\n\n'); } catch (e) { clearInterval(hb); }
  }, 30000);

  clients.add(res);

  req.on('close', () => {
    clients.delete(res);
    clearInterval(hb);
  });
});

// ── REST API ──────────────────────────────────────────────────────────────────
app.get('/api/transactions', (req, res) => {
  try {
    const rows = db.getAll(req.query);
    res.json({ ok: true, data: rows, count: rows.length });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/transactions', (req, res) => {
  try {
    const { date, type, category, amount, currency, memo, wallet } = req.body;

    if (!date || !type || !category || amount === undefined || !wallet) {
      return res.status(400).json({ ok: false, error: 'Missing required fields: date, type, category, amount, wallet' });
    }
    if (!['Expense','Income'].includes(type)) {
      return res.status(400).json({ ok: false, error: 'type must be Expense or Income' });
    }

    const row = db.insert({ date, type, category, amount: parseFloat(amount), currency: currency || 'INR', memo: memo || '', wallet });
    broadcast('new_transaction', row);
    res.status(201).json({ ok: true, data: row });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/api/summary', (req, res) => {
  try {
    res.json({ ok: true, data: db.getSummary() });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.delete('/api/transactions/:id', (req, res) => {
  try {
    db.deleteById(req.params.id);
    broadcast('delete_transaction', { id: req.params.id });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/api/health', (req, res) => res.json({ ok: true, uptime: process.uptime() }));

// Start HTTP Server
app.listen(PORT, () => {
  console.log(`\n============================================================`);
  console.log(`⚡ Hermes Web Dashboard & API running at: http://localhost:${PORT}`);
  console.log(`============================================================\n`);
});

// ── DISCORD BOT INTEGRATION ───────────────────────────────────────────────────
const TOKEN     = process.env.DISCORD_TOKEN;
let   CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID  = process.env.DISCORD_GUILD_ID;

// Auto-extract Client ID from token if token is provided
if (TOKEN && TOKEN.includes('.')) {
  try {
    const extracted = Buffer.from(TOKEN.split('.')[0], 'base64').toString('utf8');
    if (extracted && /^\d+$/.test(extracted)) {
      CLIENT_ID = extracted;
    }
  } catch (e) {}
}

if (TOKEN && TOKEN !== 'your_discord_bot_token_here') {
  startDiscordBot();
} else {
  console.warn('⚠️ DISCORD_TOKEN is not configured in .env — Discord bot disabled.');
}

function startDiscordBot() {
  let includeMessageContent = true;

  function createClient(withMessageContent) {
    const intents = [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
    ];
    if (withMessageContent && GatewayIntentBits.MessageContent) {
      intents.push(GatewayIntentBits.MessageContent);
    }
    return new Client({ intents });
  }

  let client = createClient(includeMessageContent);
  const flowState = new Map();

  async function registerCommands() {
    if (!CLIENT_ID) return;
    const commands = [
      new SlashCommandBuilder().setName('log').setDescription('Log a new expense or income transaction').toJSON(),
      new SlashCommandBuilder().setName('summary').setDescription('Show your expense summary').toJSON(),
      new SlashCommandBuilder().setName('recent').setDescription('Show your last 10 transactions').toJSON(),
    ];
    const rest = new REST({ version: '10' }).setToken(TOKEN);

    // First try Guild registration if GUILD_ID is specified
    if (GUILD_ID && GUILD_ID !== 'your_discord_guild_id_here') {
      try {
        console.log('[Discord] Registering guild slash commands...');
        await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
        console.log('[Discord] Guild slash commands registered successfully ✓');
        return;
      } catch (e) {
        console.warn('[Discord] Guild slash command registration failed:', e.message);
        console.log('[Discord] Attempting global slash command registration fallback...');
      }
    }

    // Fallback to Global registration
    try {
      console.log('[Discord] Registering global slash commands...');
      await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
      console.log('[Discord] Global slash commands registered successfully ✓');
    } catch (e) {
      console.warn('[Discord] Global slash command registration info:', e.message);
    }
  }

  function attachEvents(c) {
    c.once(Events.ClientReady, () => {
      console.log(`⚡ Hermes Discord Bot logged in as: ${c.user.tag} ✓`);
      console.log(`   Listening for commands & messages on Discord!\n`);
    });

    function typeRow() {
      return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('type_expense').setLabel('💸 Expense').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('type_income').setLabel('💰 Income').setStyle(ButtonStyle.Success),
      );
    }

    function categoryMenu(type) {
      const cats = type === 'Expense'
        ? ['Food','College','Personal','Transportation','Rent','Bills','Internship','Miscellaneous']
        : ['Work','Return','Gift','Other'];
      return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('category_select')
          .setPlaceholder('Choose a category…')
          .addOptions(cats.map(c => ({ label: c, value: c }))),
      );
    }

    function walletRow() {
      return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('mode_upi').setLabel('📱 UPI').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('mode_cash').setLabel('💵 Cash').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('mode_card').setLabel('💳 Card').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('mode_bank').setLabel('🏦 Bank Transfer').setStyle(ButtonStyle.Secondary),
      );
    }

    function amountModal(userId) {
      const modal = new ModalBuilder().setCustomId(`modal_amount_memo_${userId}`).setTitle('Amount & Memo');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('amount').setLabel('Amount (₹)').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('e.g. 140'),
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('memo').setLabel('Memo (optional)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('e.g. pani puri, petrol...'),
        ),
      );
      return modal;
    }

    function fmtTxn(t) {
      return `\`${t.date}\` | **${t.type}** | ₹${Math.abs(t.amount)} | ${t.category} | ${t.wallet}${t.memo ? ` | "${t.memo}"` : ''}`;
    }

    c.on(Events.InteractionCreate, async interaction => {
      if (interaction.isChatInputCommand() && interaction.commandName === 'log') {
        flowState.set(interaction.user.id, {});
        await interaction.reply({
          content: '⚡ **Hermes** — Step 1: What type of transaction?',
          components: [typeRow()],
        });
        return;
      }

      if (interaction.isChatInputCommand() && interaction.commandName === 'summary') {
        const { totals, byCat } = db.getSummary();
        const exp = totals.find(r => r.type === 'Expense');
        const inc = totals.find(r => r.type === 'Income');
        const te = exp ? exp.total : 0;
        const ti = inc ? inc.total : 0;
        const net = ti - te;
        const catLines = byCat.slice(0, 5).map(r => `• **${r.category}**: ₹${Math.round(r.total)}`).join('\n');
        await interaction.reply({
          embeds: [{
            color: 0x8b5cf6,
            title: '⚡ Hermes — Expense Summary',
            fields: [
              { name: '💸 Total Spent',  value: `₹${Math.round(te)}`, inline: true },
              { name: '💰 Total Income', value: `₹${Math.round(ti)}`, inline: true },
              { name: '⚖️ Net Balance',  value: `${net >= 0 ? '+' : '−'}₹${Math.abs(Math.round(net))}`, inline: true },
              { name: '📊 Top Categories', value: catLines || 'No data', inline: false },
            ],
            footer: { text: `${(exp?.count || 0) + (inc?.count || 0)} total transactions` },
          }],
        });
        return;
      }

      if (interaction.isChatInputCommand() && interaction.commandName === 'recent') {
        const rows = db.getAll().slice(0, 10);
        const lines = rows.map((r, i) => `**${i+1}.** ${fmtTxn(r)}`).join('\n');
        await interaction.reply({
          embeds: [{
            color: 0x8b5cf6,
            title: '⚡ Hermes — Recent 10 Transactions',
            description: lines || 'No transactions recorded yet.',
          }],
        });
        return;
      }

      if (interaction.isButton() && interaction.customId.startsWith('type_')) {
        const type = interaction.customId === 'type_expense' ? 'Expense' : 'Income';
        const state = flowState.get(interaction.user.id) || {};
        state.type = type;
        flowState.set(interaction.user.id, state);
        await interaction.update({
          content: `⚡ **Hermes** — Step 2: Pick a category for your **${type}**`,
          components: [categoryMenu(type)],
        });
        return;
      }

      if (interaction.isStringSelectMenu() && interaction.customId === 'category_select') {
        const state = flowState.get(interaction.user.id) || {};
        state.category = interaction.values[0];
        flowState.set(interaction.user.id, state);
        await interaction.update({
          content: `⚡ **Hermes** — Step 3: Select payment mode`,
          components: [walletRow()],
        });
        return;
      }

      if (interaction.isButton() && interaction.customId.startsWith('mode_')) {
        const walletMap = { mode_upi: 'UPI', mode_cash: 'Cash', mode_card: 'Card', mode_bank: 'Bank Transfer' };
        const state = flowState.get(interaction.user.id) || {};
        state.wallet = walletMap[interaction.customId];
        flowState.set(interaction.user.id, state);
        await interaction.showModal(amountModal(interaction.user.id));
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith('modal_amount_memo_')) {
        const state = flowState.get(interaction.user.id) || {};
        const amount = parseFloat(interaction.fields.getTextInputValue('amount'));
        const memo   = interaction.fields.getTextInputValue('memo').trim();

        if (isNaN(amount) || amount <= 0) {
          await interaction.reply({ content: '❌ Invalid amount. Enter a valid positive number.', flags: MessageFlags.Ephemeral });
          return;
        }

        const now  = new Date();
        const pad  = n => String(n).padStart(2, '0');
        const date = `${pad(now.getDate())}/${pad(now.getMonth()+1)}/${now.getFullYear()}, ${pad(now.getHours())}:${pad(now.getMinutes())}`;
        const finalAmount = state.type === 'Expense' ? -Math.abs(amount) : Math.abs(amount);

        const row = db.insert({
          date,
          type:     state.type     || 'Expense',
          category: state.category || 'Miscellaneous',
          amount:   finalAmount,
          currency: 'INR',
          memo,
          wallet:   state.wallet   || 'UPI',
        });

        flowState.delete(interaction.user.id);
        broadcast('new_transaction', row); // Live update Web Dashboard instantly!

        await interaction.reply({
          content: `✅ **Logged & Synced**: ${state.type} | ₹${Math.abs(finalAmount)} | ${state.category} | ${state.wallet}${memo ? ` | "${memo}"` : ''}`,
        });
        return;
      }
    });

    c.on(Events.MessageCreate, async message => {
      if (message.author.bot) return;

      const isDM = message.channel.type === 1;
      const isMentioned = message.mentions.has(c.user);
      const text = message.content.replace(/<@!?\d+>/g, '').trim();
      if (!text) return;

      const txns = parser.parse(text);
      if (!txns || txns.length === 0) {
        if (isDM || isMentioned) {
          await message.reply('🤔 Could not detect a transaction format. Try: *"spent 140 on chai upi"* or use `/log`');
        }
        return;
      }

      const replies = [];
      for (const txn of txns) {
        const row = db.insert(txn);
        broadcast('new_transaction', row); // Live update Web Dashboard instantly!
        replies.push(parser.formatReply(txn));
      }

      await message.reply(replies.join('\n'));
    });
  }

  registerCommands();
  attachEvents(client);

  client.login(TOKEN).catch(err => {
    if (err.message.includes('disallowed intents')) {
      console.warn('⚠️ Disallowed intents error. Retrying without MessageContent intent...');
      client = createClient(false);
      attachEvents(client);
      client.login(TOKEN).catch(e => console.error('❌ Bot login failed:', e.message));
    } else {
      console.error('❌ Discord bot login error:', err.message);
    }
  });
}
