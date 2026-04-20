import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { connectSocket, disconnectSocket } from "../lib/socket";
import { api } from "../lib/api";

const MESSAGE_PAGE_SIZE = 50;

export default function ChatPage({ user, token, onLogout }) {
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [friends, setFriends] = useState([]);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [sentRequests, setSentRequests] = useState([]);
  const [groups, setGroups] = useState([]);
  const [activeChat, setActiveChat] = useState(null);
  const [activeStatus, setActiveStatus] = useState(null);
  const [blockState, setBlockState] = useState({ blockedByMe: false, blockedMe: false });
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [groupName, setGroupName] = useState("");
  const [addGroupMembers, setAddGroupMembers] = useState([]);
  const [groupMembers, setGroupMembers] = useState([]);
  const [showMembersModal, setShowMembersModal] = useState(false);
  const [showAddMembersPanel, setShowAddMembersPanel] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [feedback, setFeedback] = useState("");
  const [unread, setUnread] = useState({});
  const [activeChatId, setActiveChatId] = useState(null);
  const [messageSelectMode, setMessageSelectMode] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState([]);
  const [editModal, setEditModal] = useState(null);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const messagesListRef = useRef(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const nearBottomRef = useRef(true);
  const scrollAfterInitialLoadRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const activeChatKeyRef = useRef(null);

  function formatLastSeen(lastSeenAt) {
    if (!lastSeenAt) return "offline";
    const date = new Date(lastSeenAt);
    const now = new Date();
    const isSameDay = date.toDateString() === now.toDateString();

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();

    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (isSameDay) return `last seen today at ${time}`;
    if (isYesterday) return `last seen yesterday at ${time}`;

    const fullDate = date.toLocaleDateString([], {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });
    return `last seen ${fullDate} at ${time}`;
  }

  async function fetchStatus(targetUserId) {
    if (!targetUserId) return;
    const { data } = await api.get(`/users/${targetUserId}/status`);
    setActiveStatus(data);
  }

  async function loadBlockStatus(targetUserId) {
    if (!targetUserId) return;
    const { data } = await api.get(`/friends/block-status/${targetUserId}`);
    setBlockState(data);
  }

  async function loadFriends() {
    const { data } = await api.get("/friends/list");
    setFriends(data);
  }

  async function loadIncomingRequests() {
    const { data } = await api.get("/friends/requests");
    setIncomingRequests(data);
  }

  async function loadSentRequests() {
    const { data } = await api.get("/friends/requests/sent");
    setSentRequests(data);
  }

  async function loadGroups() {
    const { data } = await api.get("/chats/groups");
    setGroups(data);
  }

  async function sendFriendRequest(receiverId) {
    try {
      const { data } = await api.post("/friends/request", { receiverId });
      setFeedback(data.message || "Friend request sent");
      await Promise.all([loadIncomingRequests(), loadFriends(), loadSentRequests()]);
    } catch (error) {
      const status = error.response?.status;
      const msg = error.response?.data?.message;
      if (!status) {
        setFeedback("Server not reachable. Ensure backend is running on port 4000.");
      } else {
        setFeedback(msg || `Failed to send request (${status})`);
      }
    }
  }

  async function acceptRequest(requestId) {
    try {
      const { data } = await api.post(`/friends/requests/${requestId}/accept`);
      setFeedback(data.message || "Accepted");
      await Promise.all([loadIncomingRequests(), loadFriends(), loadSentRequests()]);
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to accept request");
    }
  }

  async function loadMessages(targetChat) {
    if (!targetChat) return;
    setActiveChatId(null);
    setHasMoreOlder(false);
    try {
      const endpoint =
        targetChat.type === "direct"
          ? `/chats/direct/${targetChat.userId}/messages`
          : `/chats/groups/${targetChat.id}/messages`;
      const { data } = await api.get(endpoint, { params: { limit: MESSAGE_PAGE_SIZE } });
      setMessages(data.messages || []);
      setHasMoreOlder(data.hasMore ?? false);
      setActiveChatId(data.chatId || null);
      scrollAfterInitialLoadRef.current = true;
      nearBottomRef.current = true;
    } catch (error) {
      setMessages([]);
      setActiveChatId(null);
      setHasMoreOlder(false);
      setFeedback(error.response?.data?.message || "Cannot load chat");
    }
  }

  const onMessagesScroll = useCallback(
    (e) => {
      const el = e.currentTarget;
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      nearBottomRef.current = gap < 120;
      if (el.scrollTop > 72) return;
      if (loadingOlderRef.current || !hasMoreOlder) return;
      const chat = activeChat;
      if (!chat) return;
      const list = messagesRef.current;
      if (!list.length) return;
      const beforeId = list[0]?.id;
      if (!beforeId) return;

      loadingOlderRef.current = true;
      setLoadingOlder(true);
      const chatKey = chat.type === "direct" ? `d:${chat.userId}` : `g:${chat.id}`;
      const endpoint =
        chat.type === "direct"
          ? `/chats/direct/${chat.userId}/messages`
          : `/chats/groups/${chat.id}/messages`;
      const prevHeight = el.scrollHeight;

      api
        .get(endpoint, { params: { before: beforeId, limit: MESSAGE_PAGE_SIZE } })
        .then(({ data }) => {
          if (activeChatKeyRef.current !== chatKey) {
            loadingOlderRef.current = false;
            setLoadingOlder(false);
            return;
          }
          const older = data.messages || [];
          setHasMoreOlder(data.hasMore ?? false);
          if (older.length === 0) {
            setHasMoreOlder(false);
            loadingOlderRef.current = false;
            setLoadingOlder(false);
            return;
          }
          setMessages((prev) => [...older, ...prev]);
          requestAnimationFrame(() => {
            const box = messagesListRef.current;
            if (box && activeChatKeyRef.current === chatKey) {
              box.scrollTop = box.scrollHeight - prevHeight;
            }
            loadingOlderRef.current = false;
            setLoadingOlder(false);
          });
        })
        .catch(() => {
          setFeedback("Could not load older messages");
          loadingOlderRef.current = false;
          setLoadingOlder(false);
        });
    },
    [activeChat, hasMoreOlder]
  );

  useEffect(() => {
    activeChatKeyRef.current = activeChat
      ? activeChat.type === "direct"
        ? `d:${activeChat.userId}`
        : `g:${activeChat.id}`
      : null;
  }, [activeChat]);

  useLayoutEffect(() => {
    if (!scrollAfterInitialLoadRef.current || !messagesListRef.current || !messages.length) return;
    scrollAfterInitialLoadRef.current = false;
    const el = messagesListRef.current;
    el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
  }, [messages]);

  function exitMessageSelectMode() {
    setMessageSelectMode(false);
    setSelectedMessageIds([]);
  }

  function toggleMessageSelected(messageId) {
    setSelectedMessageIds((prev) =>
      prev.includes(messageId) ? prev.filter((id) => id !== messageId) : [...prev, messageId]
    );
  }

  const selectedMessages = messages.filter((m) => selectedMessageIds.includes(m.id));
  const canDeleteForEveryone =
    selectedMessages.length > 0 && selectedMessages.every((m) => m.sender_id === user.id);
  const canEditSelected =
    selectedMessages.length === 1 &&
    selectedMessages[0].sender_id === user.id &&
    !selectedMessages[0].deleted_for_everyone;

  /** Friends list may load after messages; use messages or friendship so Select is not hidden. */
  const canShowMessageActions =
    activeChat &&
    (activeChat.type === "group" ||
      (activeChat.type === "direct" &&
        !blockState.blockedByMe &&
        !blockState.blockedMe &&
        (isFriend(activeChat.userId) || messages.length > 0)));

  async function deleteSelectedForMe() {
    if (!selectedMessageIds.length) return;
    try {
      for (const id of selectedMessageIds) {
        await api.delete(`/messages/${id}?scope=me`);
      }
      setMessages((prev) => prev.filter((m) => !selectedMessageIds.includes(m.id)));
      exitMessageSelectMode();
    } catch (error) {
      setFeedback(error.response?.data?.message || "Could not delete messages");
    }
  }

  async function deleteSelectedForEveryone() {
    if (!canDeleteForEveryone) return;
    try {
      for (const id of selectedMessageIds) {
        await api.delete(`/messages/${id}?scope=everyone`);
      }
      setMessages((prev) =>
        prev.map((m) =>
          selectedMessageIds.includes(m.id)
            ? { ...m, content: "", deleted_for_everyone: true }
            : m
        )
      );
      exitMessageSelectMode();
    } catch (error) {
      setFeedback(error.response?.data?.message || "Could not delete for everyone");
    }
  }

  function openEditFromSelection() {
    if (!canEditSelected) return;
    const msg = selectedMessages[0];
    setEditModal({ id: msg.id, content: msg.content || "" });
    exitMessageSelectMode();
  }

  async function saveEditedMessage() {
    if (!editModal?.id || !editModal.content.trim()) return;
    try {
      const { data } = await api.patch(`/messages/${editModal.id}`, {
        content: editModal.content.trim()
      });
      const updated = data.message;
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
      setEditModal(null);
    } catch (error) {
      setFeedback(error.response?.data?.message || "Could not edit message");
    }
  }

  function isFriend(userId) {
    return friends.some((f) => f.id === userId);
  }

  function isRequestAlreadySent(userId) {
    return sentRequests.some((r) => r.receiver_id === userId && r.status === "pending");
  }

  async function createGroup() {
    const name = groupName.trim();
    if (!name) return;
    try {
      const { data } = await api.post("/chats/groups", { name });
      setFeedback(`Group "${data.chat.name}" created`);
      setGroupName("");
      await loadGroups();
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to create group");
    }
  }

  function toggleAddMember(userId) {
    setAddGroupMembers((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }

  /** Refetch members + update header count + sidebar list count — keeps modal open */
  async function syncGroupMembersFromServer(groupId) {
    const { data } = await api.get(`/chats/groups/${groupId}/members`);
    const count = data.length;
    setGroupMembers(data);
    setActiveChat((prev) =>
      prev?.type === "group" && prev.id === groupId ? { ...prev, memberCount: count } : prev
    );
    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, member_count: count } : g))
    );
    return data;
  }

  async function addMembersToActiveGroup() {
    if (!activeChat || activeChat.type !== "group" || addGroupMembers.length === 0) return;
    const groupId = activeChat.id;
    try {
      const { data } = await api.post(`/chats/groups/${groupId}/members`, {
        memberIds: addGroupMembers
      });
      setFeedback(data.message || "Members added");
      setAddGroupMembers([]);
      await syncGroupMembersFromServer(groupId);
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to add members");
    }
  }

  async function loadGroupMembers() {
    if (!activeChat || activeChat.type !== "group") return;
    try {
      await syncGroupMembersFromServer(activeChat.id);
      setShowMembersModal(true);
      setShowAddMembersPanel(false);
      setAddGroupMembers([]);
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to load group members");
    }
  }

  async function removeMember(memberId) {
    if (!activeChat || activeChat.type !== "group") return;
    const groupId = activeChat.id;
    try {
      const { data } = await api.delete(`/chats/groups/${groupId}/members/${memberId}`);
      setFeedback(data.message || "Member removed");
      await syncGroupMembersFromServer(groupId);
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to remove member");
    }
  }

  async function promoteToAdmin(memberId) {
    if (!activeChat || activeChat.type !== "group") return;
    const groupId = activeChat.id;
    try {
      const { data } = await api.post(`/chats/groups/${groupId}/admins/${memberId}`);
      setFeedback(data.message || "Promoted to admin");
      await syncGroupMembersFromServer(groupId);
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to promote admin");
    }
  }

  function openDirectChat(friend) {
    setActiveChat({ type: "direct", userId: friend.id, username: friend.username });
    setReplyTo(null);
    setUnread((prev) => ({ ...prev, [`direct:${friend.id}`]: 0 }));
  }

  function openGroupChat(group) {
    setActiveChat({
      type: "group",
      id: group.id,
      name: group.name,
      myRole: group.my_role,
      memberCount: group.member_count
    });
    setActiveStatus(null);
    setReplyTo(null);
    setUnread((prev) => ({ ...prev, [`group:${group.id}`]: 0 }));
  }

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const timeoutId = setTimeout(async () => {
      try {
        const { data } = await api.get(`/users/search?q=${encodeURIComponent(query.trim())}`);
        setResults(data);
      } catch {
        setResults([]);
      }
    }, 300);

    return () => clearTimeout(timeoutId);
  }, [query]);

  useEffect(() => {
    setMessageSelectMode(false);
    setSelectedMessageIds([]);
  }, [activeChat?.type, activeChat?.id, activeChat?.userId]);

  useEffect(() => {
    if (!activeChat) {
      setMessages([]);
      setActiveChatId(null);
      setHasMoreOlder(false);
      return;
    }
    if (activeChat.type === "direct") {
      fetchStatus(activeChat.userId);
      loadBlockStatus(activeChat.userId);
    }
    loadMessages(activeChat);
  }, [activeChat?.type, activeChat?.id, activeChat?.userId]);

  useEffect(() => {
    loadFriends();
    loadIncomingRequests();
    loadSentRequests();
    loadGroups();
  }, []);

  useEffect(() => {
    const socket = connectSocket(token);

    const onOnline = ({ userId }) => {
      setOnlineUsers((prev) => (prev.includes(userId) ? prev : [...prev, userId]));
    };
    const onOffline = ({ userId }) => {
      setOnlineUsers((prev) => prev.filter((id) => id !== userId));
      if (activeChat?.type === "direct" && activeChat.userId === userId) {
        setActiveStatus((prev) => ({
          ...(prev || {}),
          userId,
          online: false
        }));
      }
    };
    const onOnlineDetailed = ({ userId }) => {
      if (activeChat?.type === "direct" && activeChat.userId === userId) {
        setActiveStatus((prev) => ({
          ...(prev || {}),
          userId,
          online: true
        }));
      }
    };
    const onDirectMessage = (msg) => {
      const isIncoming = msg.sender_id && msg.sender_id !== user.id;

      // Append to open 1-1 chat for both incoming and outgoing messages.
      if (
        activeChat?.type === "direct" &&
        (msg.sender_id === user.id || msg.sender_id === activeChat.userId)
      ) {
        setMessages((prev) => [...prev, msg]);
        queueMicrotask(() => {
          const el = messagesListRef.current;
          if (el && nearBottomRef.current) {
            el.scrollTop = el.scrollHeight;
          }
        });
        return;
      }

      // Otherwise, count unread only for incoming messages.
      if (isIncoming) {
        const key = `direct:${msg.sender_id}`;
        setUnread((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
      }
    };
    const onGroupMessage = (msg) => {
      const key = msg.chat_id ? `group:${msg.chat_id}` : null;
      if (activeChat?.type === "group" && msg.chat_id === activeChat.id) {
        setMessages((prev) => [...prev, msg]);
        queueMicrotask(() => {
          const el = messagesListRef.current;
          if (el && nearBottomRef.current) {
            el.scrollTop = el.scrollHeight;
          }
        });
      } else if (key) {
        setUnread((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
      }
    };

    const onMessageUpdated = ({ message: msg }) => {
      if (!msg?.chat_id || msg.chat_id !== activeChatId) return;
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)));
    };

    const onMessageHiddenForMe = ({ chatId, messageId }) => {
      if (chatId !== activeChatId) return;
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
    };

    const onMessageDeletedForEveryone = ({ message: msg }) => {
      if (!msg?.chat_id || msg.chat_id !== activeChatId) return;
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)));
    };

    socket.on("presence:online", onOnline);
    socket.on("presence:online", onOnlineDetailed);
    socket.on("presence:offline", onOffline);
    socket.on("direct:message:new", onDirectMessage);
    socket.on("group:message:new", onGroupMessage);
    socket.on("message:updated", onMessageUpdated);
    socket.on("message:hidden_for_me", onMessageHiddenForMe);
    socket.on("message:deleted_for_everyone", onMessageDeletedForEveryone);

    return () => {
      socket.off("presence:online", onOnline);
      socket.off("presence:online", onOnlineDetailed);
      socket.off("presence:offline", onOffline);
      socket.off("direct:message:new", onDirectMessage);
      socket.off("group:message:new", onGroupMessage);
      socket.off("message:updated", onMessageUpdated);
      socket.off("message:hidden_for_me", onMessageHiddenForMe);
      socket.off("message:deleted_for_everyone", onMessageDeletedForEveryone);
      disconnectSocket();
    };
  }, [token, activeChat?.type, activeChat?.id, activeChat?.userId, user.id, activeChatId]);

  function sendMessage() {
    const content = draft.trim();
    if (!content || !activeChat) return;
    const socket = connectSocket(token);
    if (activeChat.type === "direct") {
      if (!isFriend(activeChat.userId) || blockState.blockedByMe || blockState.blockedMe) return;
      socket.emit(
        "direct:message",
        { toUserId: activeChat.userId, content, replyToMessageId: replyTo?.id || null },
        (ack) => {
          if (!ack?.ok) {
            setFeedback(ack?.message || "Failed to send");
            return;
          }
          setDraft("");
          setReplyTo(null);
        }
      );
      return;
    }

    socket.emit(
      "group:message",
      { groupId: activeChat.id, content, replyToMessageId: replyTo?.id || null },
      (ack) => {
        if (!ack?.ok) {
          setFeedback(ack?.message || "Failed to send");
          return;
        }
        setDraft("");
        setReplyTo(null);
      }
    );
  }

  async function toggleBlockForActiveUser() {
    if (!activeChat || activeChat.type !== "direct") return;
    try {
      if (blockState.blockedByMe) {
        const { data } = await api.delete(`/friends/block/${activeChat.userId}`);
        setFeedback(data.message || "User unblocked");
      } else {
        const { data } = await api.post(`/friends/block/${activeChat.userId}`);
        setFeedback(data.message || "User blocked");
      }
      await Promise.all([
        loadBlockStatus(activeChat.userId),
        loadFriends(),
        loadIncomingRequests(),
        loadSentRequests()
      ]);
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to update block status");
    }
  }

  async function deleteActiveGroup() {
    if (!activeChat || activeChat.type !== "group") return;
    try {
      const { data } = await api.delete(`/chats/groups/${activeChat.id}`);
      setFeedback(data.message || "Group deleted");
      setActiveChat(null);
      setMessages([]);
      await loadGroups();
    } catch (error) {
      setFeedback(error.response?.data?.message || "Failed to delete group");
    }
  }

  return (
    <div className="layout">
      <aside className="sidebar card">
        <div className="brand-block">
          <h2>Zync 💬</h2>
          <p className="muted">Talk instantly. Stay synced.</p>
        </div>
        <input
          placeholder="Search users..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="search-results">
          {results.map((item) => (
            <div key={item.id} className="user-item-wrap">
              <button
                className={`user-row ${
                  activeChat?.type === "direct" && activeChat.userId === item.id ? "active" : ""
                }`}
                onClick={() => setActiveChat({ type: "direct", userId: item.id, username: item.username })}
              >
                @{item.username}
              </button>
              {!isFriend(item.id) && !isRequestAlreadySent(item.id) ? (
                <button className="small-btn" onClick={() => sendFriendRequest(item.id)}>
                  Add
                </button>
              ) : !isFriend(item.id) && isRequestAlreadySent(item.id) ? (
                <span className="muted">Pending</span>
              ) : (
                <span className="muted">Friend</span>
              )}
            </div>
          ))}
          {!results.length ? (
            <p className="muted">Search and pick a user for 1-to-1.</p>
          ) : null}
        </div>
        {!!incomingRequests.length && (
          <div className="requests-block">
            <p className="muted">Incoming requests</p>
            {incomingRequests.map((request) => (
              <div key={request.id} className="user-item-wrap">
                <span>@{request.sender_username}</span>
                <button className="small-btn" onClick={() => acceptRequest(request.id)}>
                  Accept
                </button>
              </div>
            ))}
          </div>
        )}
        {!!sentRequests.length && (
          <div className="requests-block">
            <p className="muted">Sent requests</p>
            {sentRequests
              .filter((request) => request.status === "pending")
              .slice(0, 5)
              .map((request) => (
                <div key={request.id} className="user-item-wrap">
                  <span>@{request.receiver_username}</span>
                  <span className="muted">Pending</span>
                </div>
              ))}
          </div>
        )}
        <div className="requests-block">
          <p className="muted">Friends</p>
          {friends.length ? (
            friends.map((friend) => (
              <button key={friend.id} className="user-row row-with-badge" onClick={() => openDirectChat(friend)}>
                <span>@{friend.username}</span>
                {unread[`direct:${friend.id}`] ? (
                  <span className="badge">{unread[`direct:${friend.id}`]}</span>
                ) : null}
              </button>
            ))
          ) : (
            <p className="muted">No friends yet</p>
          )}
        </div>
        <div className="requests-block">
          <p className="muted">Groups</p>
          <div className="user-item-wrap">
            <input
              placeholder="New group name"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            />
            <button className="small-btn" onClick={createGroup}>
              Create
            </button>
          </div>
          {groups.length ? (
            groups.map((group) => (
              <button key={group.id} className="user-row row-with-badge" onClick={() => openGroupChat(group)}>
                <span>
                  # {group.name} <span className="muted">({group.member_count})</span>
                </span>
                {unread[`group:${group.id}`] ? <span className="badge">{unread[`group:${group.id}`]}</span> : null}
              </button>
            ))
          ) : (
            <p className="muted">No groups yet</p>
          )}
        </div>
      </aside>
      <main className="chat card">
        <header className="chat-header">
          <div className="chat-user">
            <div className="avatar">
              {activeChat
                ? activeChat.type === "direct"
                  ? activeChat.username?.[0]?.toUpperCase() || "U"
                  : "G"
                : "Z"}
            </div>
            <div>
              <h3>
                {activeChat
                  ? activeChat.type === "direct"
                    ? `@${activeChat.username}`
                    : `# ${activeChat.name}`
                  : `Welcome, ${user.username}`}
              </h3>
              <p className="muted">
                {activeChat?.type === "direct"
                  ? activeStatus?.online
                    ? "online"
                    : formatLastSeen(activeStatus?.lastSeenAt)
                  : activeChat?.type === "group"
                    ? `Group chat • ${activeChat.memberCount || 0} members`
                    : `Online users detected: ${onlineUsers.length}`}
              </p>
            </div>
          </div>
          <div className="header-actions">
            {activeChat?.type === "group" ? (
              <button className="small-btn" onClick={loadGroupMembers}>
                Members
              </button>
            ) : null}
            {activeChat?.type === "direct" ? (
              <button className="small-btn" onClick={toggleBlockForActiveUser}>
                {blockState.blockedByMe ? "Unblock" : "Block"}
              </button>
            ) : null}
            {activeChat?.type === "group" && activeChat.myRole === "admin" ? (
              <button className="small-btn" onClick={deleteActiveGroup}>
                Delete Group
              </button>
            ) : null}
            {canShowMessageActions ? (
              <button
                className="small-btn"
                type="button"
                onClick={() => {
                  if (messageSelectMode) exitMessageSelectMode();
                  else setMessageSelectMode(true);
                }}
              >
                {messageSelectMode ? "Done" : "Select messages"}
              </button>
            ) : null}
            <button onClick={onLogout}>Logout</button>
          </div>
        </header>
        <section className="messages">
          {!activeChat ? (
            <div className="bubble other">Pick a friend to start chatting.</div>
          ) : activeChat.type === "direct" && !isFriend(activeChat.userId) ? (
            <div className="bubble other">Send a friend request and wait for acceptance to chat.</div>
          ) : activeChat.type === "direct" && (blockState.blockedByMe || blockState.blockedMe) ? (
            <div className="bubble other">
              {blockState.blockedByMe
                ? "You blocked this user. Unblock to chat."
                : "You are blocked by this user."}
            </div>
          ) : messages.length ? (
            <>
              {loadingOlder ? (
                <div className="load-older-line muted">Loading older messages…</div>
              ) : null}
              <div
                ref={messagesListRef}
                className="messages-scroll"
                onScroll={onMessagesScroll}
              >
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`bubble-row ${messageSelectMode ? "selecting" : ""} ${
                      msg.sender_id === user.id ? "mine" : "theirs"
                    }`}
                  >
                    {messageSelectMode ? (
                      <input
                        type="checkbox"
                        className="msg-select-check"
                        checked={selectedMessageIds.includes(msg.id)}
                        onChange={() => toggleMessageSelected(msg.id)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    ) : null}
                    <div
                      role="presentation"
                      className={`bubble ${msg.sender_id === user.id ? "me" : "other"}`}
                      onClick={() => messageSelectMode && toggleMessageSelected(msg.id)}
                    >
                      {activeChat?.type === "group" ? (
                        <div className="msg-sender">@{msg.sender_username}</div>
                      ) : null}
                      {msg.reply_to_message_id ? (
                        <div className="reply-tag">
                          @{msg.reply_to_sender_username}:{" "}
                          {msg.reply_to_content ?? "Original message unavailable"}
                        </div>
                      ) : null}
                      {msg.deleted_for_everyone ? (
                        <span className="deleted-msg">This message was deleted</span>
                      ) : (
                        <>
                          {msg.content}
                          {msg.edited_at ? <span className="edited-label"> (edited)</span> : null}
                        </>
                      )}
                      {!messageSelectMode ? (
                        <div className="msg-actions">
                          <button
                            className="icon-btn"
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReplyTo(msg);
                            }}
                            title="Reply"
                          >
                            ↩
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="bubble other">You are friends now. Say hi 👋</div>
          )}
        </section>
        {messageSelectMode && activeChat ? (
          <div className="selection-bar">
            <span className="muted">{selectedMessageIds.length} selected</span>
            <button
              className="small-btn"
              type="button"
              onClick={deleteSelectedForMe}
              disabled={!selectedMessageIds.length}
            >
              Delete for me
            </button>
            <button
              className="small-btn"
              type="button"
              onClick={deleteSelectedForEveryone}
              disabled={!canDeleteForEveryone}
              title={
                canDeleteForEveryone || !selectedMessageIds.length
                  ? ""
                  : "Only your own messages can be deleted for everyone"
              }
            >
              Delete for everyone
            </button>
            <button
              className="small-btn"
              type="button"
              onClick={openEditFromSelection}
              disabled={!canEditSelected}
              title={
                canEditSelected
                  ? ""
                  : "Select one of your own messages to edit"
              }
            >
              Edit
            </button>
            <button className="small-btn" type="button" onClick={exitMessageSelectMode}>
              Cancel
            </button>
          </div>
        ) : null}
        {replyTo ? (
          <div className="replying-bar">
            @{replyTo.sender_username}: {replyTo.content}
            <button className="small-btn" onClick={() => setReplyTo(null)}>
              Cancel
            </button>
          </div>
        ) : null}
        <footer className="composer">
          <input
            placeholder={
              activeChat
                ? activeChat.type === "direct" && !isFriend(activeChat.userId)
                  ? "Friend request needed"
                  : activeChat.type === "direct" && (blockState.blockedByMe || blockState.blockedMe)
                    ? "Chat unavailable"
                  : "Type your message..."
                : "Select a chat"
            }
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                sendMessage();
              }
            }}
            disabled={
              messageSelectMode ||
              !activeChat ||
              (activeChat.type === "direct" &&
                (!isFriend(activeChat.userId) || blockState.blockedByMe || blockState.blockedMe))
            }
          />
          <button
            onClick={sendMessage}
            disabled={
              messageSelectMode ||
              !activeChat ||
              (activeChat.type === "direct" &&
                (!isFriend(activeChat.userId) || blockState.blockedByMe || blockState.blockedMe))
            }
          >
            Send
          </button>
        </footer>
        {feedback ? <p className="message">{feedback}</p> : null}
      </main>
      {showMembersModal && activeChat?.type === "group" ? (
        <div className="modal-overlay" onClick={() => setShowMembersModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h4># {activeChat.name} members</h4>
              <div className="member-actions">
                {activeChat.myRole === "admin" ? (
                  <button className="small-btn" onClick={() => setShowAddMembersPanel((v) => !v)}>
                    {showAddMembersPanel ? "Done" : "Add"}
                  </button>
                ) : null}
                <button className="small-btn" onClick={() => setShowMembersModal(false)}>
                  Close
                </button>
              </div>
            </div>
            {showAddMembersPanel && activeChat.myRole === "admin" ? (
              <div className="add-panel">
                <p className="muted">Add friends</p>
                <div className="mini-select-list">
                  {(() => {
                    const existing = new Set(groupMembers.map((m) => m.user_id));
                    const candidates = friends.filter((f) => !existing.has(f.id));
                    if (!candidates.length) return <p className="muted">No more friends to add</p>;
                    return candidates.slice(0, 20).map((friend) => (
                      <label key={friend.id} className="mini-check">
                        <input
                          type="checkbox"
                          checked={addGroupMembers.includes(friend.id)}
                          onChange={() => toggleAddMember(friend.id)}
                        />
                        <span>@{friend.username}</span>
                      </label>
                    ));
                  })()}
                </div>
                <button className="small-btn" onClick={addMembersToActiveGroup} disabled={!addGroupMembers.length}>
                  Add Selected
                </button>
              </div>
            ) : null}
            <div className="mini-select-list">
              {groupMembers.map((member) => (
                <div key={member.user_id} className="member-row">
                  <span>
                    @{member.username} <span className="muted">({member.role})</span>
                  </span>
                  {activeChat.myRole === "admin" && member.user_id !== user.id ? (
                    <div className="member-actions">
                      {member.role !== "admin" ? (
                        <button className="small-btn" onClick={() => promoteToAdmin(member.user_id)}>
                          Make admin
                        </button>
                      ) : null}
                      <button className="small-btn" onClick={() => removeMember(member.user_id)}>
                        Remove
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {editModal ? (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h4>Edit message</h4>
            <textarea
              className="edit-msg-textarea"
              rows={4}
              value={editModal.content}
              onChange={(e) => setEditModal((prev) => ({ ...prev, content: e.target.value }))}
            />
            <div className="member-actions">
              <button className="small-btn" type="button" onClick={() => setEditModal(null)}>
                Cancel
              </button>
              <button className="small-btn" type="button" onClick={saveEditedMessage}>
                Save
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
