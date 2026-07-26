'use strict';
require('dotenv').config();
const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  Events
} = require('discord.js');
const db     = require('./db');
const parser = require('./parser');
const http   = require('http');

const TOKEN     = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID  = process.env.DISCORD_GUILD_ID;

if (!TOKEN || TOKEN === 'your_discord_bot_token_here') {
  console.error('❌ DISCORD_TOKEN not set in .env — Discord bot cannot start.');
  console.error('👉 Open .env and add your DISCORD_TOKEN, DISCORD_CLIENT_ID, and DISCORD_GUILD_ID.');
  process.exit(1);
}

function notifyDashboard(row) {
  try {
    const body = JSON.stringify(row);
    const req = http.request({
      hostname: 'localhost',
      port: process.env.PORT || 3000,
      path: '/api/events-internal',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    });
    req.on('error', () => {}); // Ignore if dashboard server isn't running
    req.write(body);
    req.end();
  } catch (e) {}
}

async function registerCommands() {
  if (!CLIENT_ID || CLIENT_ID === 'your_discord_client_id_here' || !GUILD_ID || GUILD_ID === 'your_discord_guild_id_here') {
    console.warn('⚠️ DISCORD_CLIENT_ID or DISCORD_GUILD_ID not set in .env. Skipping slash command registration.');
    console.warn('   Free-text messages will still work in DMs / channels!');
    return;
  }

  const commands = [
    new SlashCommandBuilder()
      .setName('log')
      .setDescription('Log a new expense or income transaction')
      .toJSON(),
    new SlashCommandBuilder()
      .setName('summary')
      .setDescription('Show your expense summary')
      .toJSON(),
    new SlashCommandBuilder()
      .setName('recent')
      .setDescription('Show your last 10 transactions')
      .toJSON(),
  ];

  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    console.log('[Discord] Registering slash commands...');
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log('[Discord] Slash commands registered successfully ✓');
  } catch (e) {
    console.error('[Discord] Failed to register slash commands:', e.message);
  }
}

const flowState = new Map();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
});

client.once(Events.ClientReady, () => {
  console.log(`\n⚡ Hermes Discord Bot logged in as: ${client.user.tag} ✓`);
  console.log(`   Connected and listening for commands & messages!\n`);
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

client.on(Events.InteractionCreate, async interaction => {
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
        footer: { text: `${(exp?.count || 0) + (inc?.count || 0)} total transactions in database` },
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
      await interaction.reply({ content: '❌ Invalid amount. Please enter a valid positive number.', ephemeral: true });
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
    notifyDashboard(row);

    await interaction.reply({
      content: `✅ **Logged to Database**: ${state.type} | ₹${Math.abs(finalAmount)} | ${state.category} | ${state.wallet}${memo ? ` | "${memo}"` : ''}`,
    });
    return;
  }
});

// Free-text message parsing in DMs or Channel mentions
client.on(Events.MessageCreate, async message => {
  if (message.author.bot) return;

  const isDM = message.channel.type === 1;
  const isMentioned = message.mentions.has(client.user);
  if (!isDM && !isMentioned) return;

  const text = message.content.replace(/<@!?\d+>/g, '').trim();
  if (!text) return;

  const txns = parser.parse(text);
  if (!txns || txns.length === 0) {
    await message.reply('🤔 Could not detect a transaction format. Try something like: *"spent 140 on chai upi"* or use `/log`');
    return;
  }

  const replies = [];
  for (const txn of txns) {
    const row = db.insert(txn);
    notifyDashboard(row);
    replies.push(parser.formatReply(txn));
  }

  await message.reply(replies.join('\n'));
});

registerCommands().then(() => client.login(TOKEN));
