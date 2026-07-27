'use strict';
require('dotenv').config();
const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
  Events, MessageFlags
} = require('discord.js');
const http = require('http');

const db     = require('./db');
const parser = require('./parser');
const { EXPENSE_CATS, INCOME_CATS, WALLETS, toIsoDate, formatDisplayDate } = require('./config');

const TOKEN     = process.env.DISCORD_TOKEN;
let   CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID  = process.env.DISCORD_GUILD_ID;

if (!TOKEN || TOKEN === 'your_discord_bot_token_here') {
  console.warn('⚠️ DISCORD_TOKEN is not configured in .env — Discord bot disabled.');
  console.warn('👉 Edit .env and set your DISCORD_TOKEN, DISCORD_CLIENT_ID, and DISCORD_GUILD_ID to enable Discord bot.');
  process.exit(0);
}

if ((!CLIENT_ID || CLIENT_ID === 'your_discord_client_id_here') && TOKEN.includes('.')) {
  try {
    const extracted = Buffer.from(TOKEN.split('.')[0], 'base64').toString('utf8');
    if (extracted && /^\d+$/.test(extracted)) {
      CLIENT_ID = extracted;
    }
  } catch (e) {}
}

function notifyDashboard(event, data) {
  try {
    const body = JSON.stringify({ event, data });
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
    req.on('error', () => {});
    req.write(body);
    req.end();
  } catch (e) {}
}

async function registerCommands() {
  if (!CLIENT_ID) return;
  const commands = [
    new SlashCommandBuilder().setName('log').setDescription('Show Expense, Income & Summary action buttons').toJSON(),
    new SlashCommandBuilder().setName('summary').setDescription('Show your expense summary').toJSON(),
    new SlashCommandBuilder().setName('recent').setDescription('Show recent transactions to edit or delete').toJSON(),
    new SlashCommandBuilder()
      .setName('delete')
      .setDescription('Delete a transaction by ID')
      .addIntegerOption(opt => opt.setName('id').setDescription('Transaction ID to delete').setRequired(true))
      .toJSON(),
  ];
  const rest = new REST({ version: '10' }).setToken(TOKEN);

  if (GUILD_ID && GUILD_ID !== 'your_discord_guild_id_here') {
    try {
      console.log('[Discord] Registering guild slash commands...');
      await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
      console.log('[Discord] Guild slash commands registered successfully ✓');
      return;
    } catch (e) {
      console.warn('[Discord] Guild slash command registration failed:', e.message);
    }
  }

  try {
    console.log('[Discord] Registering global slash commands...');
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log('[Discord] Global slash commands registered successfully ✓');
  } catch (e) {
    console.warn('[Discord] Global slash command registration info:', e.message);
  }
}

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

let client = createClient(true);

// ── Action Buttons Component ───────────────────────────────────────────────
function mainActionRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('start_expense').setLabel('💸 Expense').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('start_income').setLabel('💰 Income').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('show_summary').setLabel('📊 Summary').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('show_recent').setLabel('📜 Recent').setStyle(ButtonStyle.Secondary),
  );
}

// ── Form Modals ────────────────────────────────────────────────────────────
function directExpenseModal() {
  const modal = new ModalBuilder().setCustomId('modal_direct_expense').setTitle('💸 Log New Expense');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('amount').setLabel('Amount (₹)').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('e.g. 140')
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('category').setLabel('Category').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('Food, College, Personal, Transport, Rent, Bills, Internship')
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('wallet').setLabel('Payment Mode (default: UPI)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('UPI, Cash, Card, Bank Transfer')
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('memo').setLabel('Memo (optional)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('e.g. pani puri, petrol...')
    )
  );
  return modal;
}

function directIncomeModal() {
  const modal = new ModalBuilder().setCustomId('modal_direct_income').setTitle('💰 Log New Income');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('amount').setLabel('Amount (₹)').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('e.g. 5000')
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('category').setLabel('Category').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('Work, Return, Gift, Other')
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('wallet').setLabel('Payment Mode (default: UPI)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('UPI, Cash, Card, Bank Transfer')
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('memo').setLabel('Memo (optional)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('e.g. salary, stipend, freelance...')
    )
  );
  return modal;
}

function directEditModal(txn) {
  const modal = new ModalBuilder().setCustomId(`modal_edit_${txn.id}`).setTitle(`✏️ Edit Transaction #${txn.id}`);
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('amount').setLabel('Amount (₹)').setStyle(TextInputStyle.Short).setRequired(true).setValue(String(Math.abs(txn.amount)))
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('category').setLabel('Category').setStyle(TextInputStyle.Short).setRequired(true).setValue(txn.category)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('wallet').setLabel('Payment Mode').setStyle(TextInputStyle.Short).setRequired(false).setValue(txn.wallet)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('memo').setLabel('Memo (optional)').setStyle(TextInputStyle.Short).setRequired(false).setValue(txn.memo || '')
    )
  );
  return modal;
}

function matchCategory(input, type) {
  if (!input) return type === 'Expense' ? 'Miscellaneous' : 'Other';
  const clean = input.trim().toLowerCase();
  const catList = type === 'Expense' ? EXPENSE_CATS : INCOME_CATS;
  const found = catList.find(c => c.toLowerCase() === clean);
  if (found) return found;
  const partial = catList.find(c => c.toLowerCase().startsWith(clean));
  if (partial) return partial;
  return input.trim().charAt(0).toUpperCase() + input.trim().slice(1);
}

function matchWallet(input) {
  if (!input) return 'UPI';
  const clean = input.trim().toLowerCase();
  if (clean.includes('cash')) return 'Cash';
  if (clean.includes('card')) return 'Card';
  if (clean.includes('bank') || clean.includes('transfer')) return 'Bank Transfer';
  return 'UPI';
}

function fmtTxn(t) {
  const dateStr = formatDisplayDate(t.date);
  return `\`${dateStr}\` | **${t.type}** | ₹${Math.abs(t.amount)} | ${t.category} | ${t.wallet}${t.memo ? ` | "${t.memo}"` : ''}`;
}

function buildSummaryEmbed() {
  const { totals, byCat } = db.getSummary();
  const exp = totals.find(r => r.type === 'Expense');
  const inc = totals.find(r => r.type === 'Income');
  const te = exp ? exp.total : 0;
  const ti = inc ? inc.total : 0;
  const net = ti - te;
  const catLines = byCat.slice(0, 5).map(r => `• **${r.category}**: ₹${Math.round(r.total)}`).join('\n');
  return {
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
    components: [mainActionRow()]
  };
}

function buildRecentEmbed() {
  const rows = db.getAll().slice(0, 10);
  const lines = rows.map((r, i) => `**${i+1}.** \`[#${r.id}]\` ${fmtTxn(r)}`).join('\n');

  const components = [];
  if (rows.length > 0) {
    const selectMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('select_txn_action')
        .setPlaceholder('Select a transaction to Edit or Delete…')
        .addOptions(rows.map(r => ({
          label: `#${r.id}: ₹${Math.abs(r.amount)} - ${r.category}`,
          description: r.memo ? `"${r.memo}"` : `${r.type} via ${r.wallet}`,
          value: String(r.id)
        })))
    );
    components.push(selectMenu);
  }
  components.push(mainActionRow());

  return {
    embeds: [{
      color: 0x8b5cf6,
      title: '⚡ Hermes — Recent Transactions',
      description: lines || 'No transactions recorded yet.',
    }],
    components
  };
}

function attachEvents(c) {
  c.once(Events.ClientReady, () => {
    console.log(`\n⚡ Hermes Discord Bot logged in as: ${c.user.tag} ✓`);
    console.log(`   Listening for commands & messages on Discord!\n`);
  });

  c.on(Events.InteractionCreate, async interaction => {
    // ── Slash Commands ──────────────────────────────────────────────────
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'log') {
        await interaction.reply({
          content: '⚡ **Hermes Expense Tracker** — Select an action below:',
          components: [mainActionRow()],
        });
        return;
      }
      if (interaction.commandName === 'summary') {
        await interaction.reply(buildSummaryEmbed());
        return;
      }
      if (interaction.commandName === 'recent') {
        await interaction.reply(buildRecentEmbed());
        return;
      }
      if (interaction.commandName === 'delete') {
        const id = interaction.options.getInteger('id');
        const existing = db.getById(id);
        if (!existing) {
          await interaction.reply({ content: `❌ Transaction #${id} not found.`, flags: MessageFlags.Ephemeral });
          return;
        }
        db.deleteById(id);
        notifyDashboard('delete_transaction', { id });
        await interaction.reply({
          content: `🗑️ **Deleted Transaction #${id}**: ${existing.type} | ₹${Math.abs(existing.amount)} | ${existing.category}\n\n👇 **Next Action:**`,
          components: [mainActionRow()]
        });
        return;
      }
    }

    // ── Action Buttons ──────────────────────────────────────────────────
    if (interaction.isButton()) {
      if (interaction.customId === 'start_expense') {
        await interaction.showModal(directExpenseModal());
        return;
      }
      if (interaction.customId === 'start_income') {
        await interaction.showModal(directIncomeModal());
        return;
      }
      if (interaction.customId === 'show_summary') {
        await interaction.reply(buildSummaryEmbed());
        return;
      }
      if (interaction.customId === 'show_recent') {
        await interaction.reply(buildRecentEmbed());
        return;
      }

      if (interaction.customId.startsWith('edit_txn_')) {
        const id = parseInt(interaction.customId.replace('edit_txn_', ''), 10);
        const txn = db.getById(id);
        if (!txn) {
          await interaction.reply({ content: `❌ Transaction #${id} not found.`, flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.showModal(directEditModal(txn));
        return;
      }

      if (interaction.customId.startsWith('delete_txn_')) {
        const id = parseInt(interaction.customId.replace('delete_txn_', ''), 10);
        const txn = db.getById(id);
        if (!txn) {
          await interaction.reply({ content: `❌ Transaction #${id} not found.`, flags: MessageFlags.Ephemeral });
          return;
        }
        db.deleteById(id);
        notifyDashboard('delete_transaction', { id });
        await interaction.reply({
          content: `🗑️ **Deleted Transaction #${id}**: ${txn.type} | ₹${Math.abs(txn.amount)} | ${txn.category}\n\n👇 **Next Action:**`,
          components: [mainActionRow()]
        });
        return;
      }
    }

    // ── String Select Menu for Recent Transactions ──────────────────────
    if (interaction.isStringSelectMenu() && interaction.customId === 'select_txn_action') {
      const id = parseInt(interaction.values[0], 10);
      const txn = db.getById(id);
      if (!txn) {
        await interaction.reply({ content: `❌ Transaction #${id} not found.`, flags: MessageFlags.Ephemeral });
        return;
      }

      const actionButtons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`edit_txn_${id}`).setLabel(`✏️ Edit #${id}`).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`delete_txn_${id}`).setLabel(`🗑️ Delete #${id}`).setStyle(ButtonStyle.Danger)
      );

      await interaction.reply({
        content: `📌 **Selected Transaction #${id}**:\n${fmtTxn(txn)}\n\nWhat would you like to do?`,
        components: [actionButtons, mainActionRow()]
      });
      return;
    }

    // ── Direct Form & Edit Form Modal Submissions ────────────────────────
    if (interaction.isModalSubmit()) {
      if (interaction.customId === 'modal_direct_expense' || interaction.customId === 'modal_direct_income') {
        const isExpense = interaction.customId === 'modal_direct_expense';
        const type = isExpense ? 'Expense' : 'Income';
        const rawAmount = interaction.fields.getTextInputValue('amount');
        const rawCategory = interaction.fields.getTextInputValue('category');
        const rawWallet = interaction.fields.getTextInputValue('wallet');
        const memo = interaction.fields.getTextInputValue('memo').trim();

        const amount = parseFloat(rawAmount);
        if (isNaN(amount) || amount <= 0) {
          await interaction.reply({ content: '❌ Invalid amount. Please enter a positive number.', flags: MessageFlags.Ephemeral });
          return;
        }

        const category = matchCategory(rawCategory, type);
        const wallet   = matchWallet(rawWallet);
        const isoDate  = toIsoDate(new Date());
        const finalAmount = isExpense ? -Math.abs(amount) : Math.abs(amount);

        const row = db.insert({
          date:     isoDate,
          type,
          category,
          amount:   finalAmount,
          currency: 'INR',
          memo,
          wallet,
        });

        notifyDashboard('new_transaction', row);

        await interaction.reply({
          content: `✅ **Logged & Synced**: ${type} | ₹${Math.abs(finalAmount)} | ${category} | ${wallet}${memo ? ` | "${memo}"` : ''}\n\n👇 **Next Action:**`,
          components: [mainActionRow()]
        });
        return;
      }

      if (interaction.customId.startsWith('modal_edit_')) {
        const id = parseInt(interaction.customId.replace('modal_edit_', ''), 10);
        const existing = db.getById(id);
        if (!existing) {
          await interaction.reply({ content: `❌ Transaction #${id} not found.`, flags: MessageFlags.Ephemeral });
          return;
        }

        const rawAmount = interaction.fields.getTextInputValue('amount');
        const rawCategory = interaction.fields.getTextInputValue('category');
        const rawWallet = interaction.fields.getTextInputValue('wallet');
        const memo = interaction.fields.getTextInputValue('memo').trim();

        const amount = parseFloat(rawAmount);
        if (isNaN(amount) || amount <= 0) {
          await interaction.reply({ content: '❌ Invalid amount. Please enter a positive number.', flags: MessageFlags.Ephemeral });
          return;
        }

        const category = matchCategory(rawCategory, existing.type);
        const wallet   = matchWallet(rawWallet);
        const finalAmount = existing.type === 'Expense' ? -Math.abs(amount) : Math.abs(amount);

        const updated = db.updateById(id, {
          date: existing.date,
          type: existing.type,
          category,
          amount: finalAmount,
          currency: 'INR',
          memo,
          wallet
        });

        notifyDashboard('update_transaction', updated);

        await interaction.reply({
          content: `✏️ **Updated Transaction #${id}**: ${existing.type} | ₹${Math.abs(finalAmount)} | ${category} | ${wallet}${memo ? ` | "${memo}"` : ''}\n\n👇 **Next Action:**`,
          components: [mainActionRow()]
        });
        return;
      }
    }
  });

  // ── Free-Text Messages ─────────────────────────────────────────────────
  c.on(Events.MessageCreate, async message => {
    if (message.author.bot) return;

    const isDM = message.channel.type === 1;
    const isMentioned = message.mentions.has(c.user);
    if (!isDM && !isMentioned) return;

    const text = message.content.replace(/<@!?\d+>/g, '').trim();
    if (!text) return;

    const txns = parser.parse(text);
    if (!txns || txns.length === 0) {
      await message.reply({
        content: '🤔 Could not detect a transaction format. Try typing *"spent 140 on chai upi"* or click a button below:',
        components: [mainActionRow()]
      });
      return;
    }

    const replies = [];
    for (const txn of txns) {
      const row = db.insert(txn);
      notifyDashboard('new_transaction', row);
      replies.push(parser.formatReply(txn));
    }

    await message.reply({
      content: replies.join('\n') + '\n\n👇 **Next Action:**',
      components: [mainActionRow()]
    });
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
