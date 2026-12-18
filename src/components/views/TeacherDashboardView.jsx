import CherryBlossomBackground from '../common/CherryBlossomBackground.jsx';
import AnnouncementManagementPanel from '../teacher/AnnouncementManagementPanel.jsx';
import AssessmentManagementPanel from '../teacher/AssessmentManagementPanel.jsx';
import ClassManagementPanel from '../teacher/ClassManagementPanel.jsx';
import HallOfFamePanel from '../teacher/HallOfFamePanel.jsx';
import LeaderboardPanel from '../teacher/LeaderboardPanel.jsx';
import QuizManagementPanel from '../teacher/QuizManagementPanel.jsx';
import RoomManagementPanel from '../teacher/RoomManagementPanel.jsx';
import ShopPointManagementPanel from '../teacher/ShopPointManagementPanel.jsx';
import StudentRosterPanel from '../teacher/StudentRosterPanel.jsx';
import GameAvailabilityPanel from '../teacher/GameAvailabilityPanel.jsx';
import TeacherHeader from '../teacher/TeacherHeader.jsx';
import TeacherDuelHistoryPanel from '../teacher/TeacherDuelHistoryPanel.jsx';
import TeacherDuelLivePanel from '../teacher/TeacherDuelLivePanel.jsx';
import WordManagementPanel from '../teacher/WordManagementPanel.jsx';
import TypingGrowthPanel from '../teacher/TypingGrowthPanel.jsx';

export default function TeacherDashboardView({
  activeSection = 'overview',
  closedGames = null,
  gameLinks,
  onAddGameLink,
  gameAvailabilityError = null,
  onGameAvailabilityChange,
  setActiveSection = () => {},
  getLeaderboard = () => [],
  currentTime = Date.now(),
  onLogout = () => {},
  authorizeGrowth = () => false,
  handleCreateRoom = () => {},
  roomFocusGuard = false,
  setRoomFocusGuard,
  classFocusGuard = false,
  setClassFocusGuard,
  roomQuizEnabled = true,
  setRoomQuizEnabled,
  classQuizEnabled = true,
  setClassQuizEnabled,
  newRoomName = '',
  setNewRoomName = () => {},
  roomMode = 'ko',
  elementConfig,
  setElementConfig,
  classElementConfig,
  setClassElementConfig,
  subwayConfig,
  setSubwayConfig,
  classSubwayConfig,
  setClassSubwayConfig,
  setRoomMode = () => {},
  roomDuration = '300',
  setRoomDuration = () => {},
  rooms = [],
  viewingRoomId = '',
  setViewingRoomId = () => {},
  handleDeleteRoom = () => {},
  startRoomGame = () => {},
  requestScoreSync = () => {},
  onAllowReentry = () => {},
  reentryPendingIds = [],
  finalizeRankRewards = () => {},
  finishedScoreboard = null,
  handleSaveAnnouncement = () => {},
  annTitle = '',
  setAnnTitle = () => {},
  annContent = '',
  setAnnContent = () => {},
  annIsAlert = false,
  setAnnIsAlert = () => {},
  editingAnnId = null,
  announcements = [],
  editAnnouncement = () => {},
  handleDeleteAnnouncement = () => {},
  cancelEditAnnouncement = () => {},
  handleSaveQuiz = () => {},
  quizQuestion = '',
  setQuizQuestion = () => {},
  quizOptions = ['', '', '', ''],
  setQuizOptions = () => {},
  quizAnswer = 0,
  setQuizAnswer = () => {},
  quizzes = [],
  handleDeleteQuiz = () => {},
  wordText = '',
  setWordText = () => {},
  wordLanguage = 'ko',
  setWordLanguage = () => {},
  words = [],
  handleSaveWord = () => {},
  handleDeleteWord = () => {},
  classes = [],
  selectedClassId = '',
  setSelectedClassId = () => {},
  classGrade = '1',
  setClassGrade = () => {},
  classNumber = '1',
  setClassNumber = () => {},
  classRoomMode = 'ko',
  setClassRoomMode = () => {},
  classRoomDuration = '300',
  setClassRoomDuration = () => {},
  handleCreateClass = () => {},
  handleDeleteClass = () => {},
  openClassRoom = () => {},
  deleteClassRoomSession = () => {},
  students = [],
  studentBulkText = '',
  setStudentBulkText = () => {},
  handleBulkAddStudents = () => {},
  handleDeleteStudent = () => {},
  handleRegenerateStudentPin = () => {},
  handleResetStudentPin = () => {},
  handleResetClassStudentPins = () => {},
  handleSyncPublicRoster = () => {},
  handleSetStudentPoints = () => {},
  handleGrantClassPoints = async () => false,
  isClassPointsGranting = false,
  handleAdjustStudentPoints = () => {},
  handleGrantStudentCosmetic = () => {},
  handleRemoveStudentCosmetic = () => {},
  handleResetStudentCosmetics = () => {},
  shopItems = [],
  shopPurchases = [],
  handleSaveShopItem = () => {},
  handleDeleteShopItem = () => {},
  classEntryCount = 0,
  hallOfFameMonthKey = '',
  setHallOfFameMonthKey = () => {},
  hallOfFame = {},
  monthlyScores = [],
  hallOfFameScoreCount = 0,
  hallOfFameSavedAt = null,
  refreshHallOfFame = () => {},
  canRefreshHallOfFameToday = true,
  isHallOfFameLoading = false,
  hallOfFameError = null,
  grantHallOfFameTitles = () => {},
  revokeHallOfFameTitles = () => {},
  isHallTitleBatchUpdating = false,
  hallOfFameTitlesReady = false,
  duelHistoryRecords = [],
  duelHistoryLoading = false,
  duelHistoryHasMore = false,
  duelHistoryError = '',
  openDuelHistory = () => {},
  loadMoreDuelHistory = () => {},
  refreshDuelHistory = () => {},
  liveDuels = [],
  selectedLiveDuelId = '',
  setSelectedLiveDuelId = () => {},
  selectedLiveDuel = null,
  selectedLiveScores = [],
  liveDuelsLoading = false,
  liveDuelsError = null,
  liveDuelDetailError = null,
  finalizingLiveDuelId = '',
  finalizeSelectedLiveDuel = () => {},
  cancelAllLiveDuels = () => {},
  isCancellingAllLiveDuels = false,
  duelEnabled = true,
  duelAvailabilityLoading = false,
  duelAvailabilityError = null,
  toggleDuelAvailability = () => {},
  isUpdatingDuelAvailability = false,
  onLiveSectionChange = () => {},
}) {
  const toMillis = (value) => {
    if (!value) return 0;
    if (typeof value === 'number') return value;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.seconds === 'number') return value.seconds * 1000;
    return 0;
  };

  const leaderboardScores = getLeaderboard();
  const roomTotalScore = leaderboardScores.reduce((sum, score) => sum + (score.score || 0), 0);
  const participantCount = leaderboardScores.length;
  const roomAverageScore = participantCount > 0 ? Math.floor(roomTotalScore / participantCount) : 0;
  const selectedClass = classes.find((classItem) => classItem.id === selectedClassId) || null;
  const scoreboardClassRooms = rooms
    .filter((room) => room.entryType === 'class' && room.classId === selectedClassId)
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  const guestRooms = rooms
    .filter((room) => room.entryType !== 'class')
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  const selectedClassRooms = rooms.filter((room) => {
    if (room.entryType !== 'class' || room.classId !== selectedClassId) return false;
    if (room.status === 'waiting') return true;
    if (room.status !== 'playing') return false;
    const expiresAt = toMillis(room.expiresAt);
    return !expiresAt || expiresAt > currentTime;
  });
  const selectedClassRoom = selectedClassRooms.find((room) => room.id === viewingRoomId) || null;
  const selectedClassRoomScores = selectedClassRoom ? leaderboardScores : [];
  const selectedClassEntryCount = new Set(
    selectedClassRoomScores
      .filter((score) => score.studentId)
      .map((score) => score.studentId),
  ).size;
  const selectSection = (sectionId) => {
    setActiveSection(sectionId);
    if (sectionId === 'duels') openDuelHistory();
    onLiveSectionChange(sectionId === 'duelLive');
  };

  return (
    <div className="min-h-screen spring-bg p-4 md:p-8">
      <CherryBlossomBackground />
      <div className="max-w-6xl mx-auto space-y-6 z-10 relative">
        <TeacherHeader
          onLogout={onLogout}
          activeSection={activeSection}
          setActiveSection={selectSection}
        />

        {activeSection === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <RoomManagementPanel
              handleCreateRoom={handleCreateRoom}
              quizEnabled={roomQuizEnabled}
              setQuizEnabled={setRoomQuizEnabled}
              focusGuardEnabled={roomFocusGuard}
              setFocusGuardEnabled={setRoomFocusGuard}
              newRoomName={newRoomName}
              setNewRoomName={setNewRoomName}
              roomMode={roomMode}
              elementConfig={elementConfig}
              setElementConfig={setElementConfig}
              subwayConfig={subwayConfig}
              setSubwayConfig={setSubwayConfig}
              setRoomMode={setRoomMode}
              roomDuration={roomDuration}
              setRoomDuration={setRoomDuration}
              classes={classes}
              selectedClassId={selectedClassId}
              setSelectedClassId={setSelectedClassId}
              classRooms={scoreboardClassRooms}
              guestRooms={guestRooms}
              currentTime={currentTime}
              viewingRoomId={viewingRoomId}
              setViewingRoomId={setViewingRoomId}
              handleDeleteRoom={handleDeleteRoom}
            />
            <LeaderboardPanel
              leaderboardScores={leaderboardScores}
              students={finishedScoreboard ? finishedScoreboard.result?.students || []
                : rooms.some(room => room.id === viewingRoomId && room.entryType === 'class' && room.classId === selectedClassId) ? students : []}
              rooms={rooms}
              viewingRoomId={viewingRoomId}
              participantCount={participantCount}
              roomAverageScore={roomAverageScore}
              currentTime={currentTime}
              startRoomGame={startRoomGame}
              requestScoreSync={requestScoreSync}
              onAllowReentry={onAllowReentry}
              reentryPendingIds={reentryPendingIds}
              finalizeRankRewards={finalizeRankRewards}
              finishedScoreboard={finishedScoreboard}
            />
          </div>
        )}

        {activeSection === 'classes' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ClassManagementPanel
              classes={classes}
              selectedClassId={selectedClassId}
              setSelectedClassId={setSelectedClassId}
              classGrade={classGrade}
              setClassGrade={setClassGrade}
              classNumber={classNumber}
              setClassNumber={setClassNumber}
              classRoomMode={classRoomMode}
              elementConfig={classElementConfig}
              setElementConfig={setClassElementConfig}
              focusGuardEnabled={classFocusGuard}
              setFocusGuardEnabled={setClassFocusGuard}
              quizEnabled={classQuizEnabled}
              setQuizEnabled={setClassQuizEnabled}
              subwayConfig={classSubwayConfig}
              setSubwayConfig={setClassSubwayConfig}
              setClassRoomMode={setClassRoomMode}
              classRoomDuration={classRoomDuration}
              setClassRoomDuration={setClassRoomDuration}
              handleCreateClass={handleCreateClass}
              handleDeleteClass={handleDeleteClass}
              openClassRoom={openClassRoom}
              classRooms={selectedClassRooms}
              selectedClassRoomId={viewingRoomId}
              selectClassRoomSession={setViewingRoomId}
              deleteClassRoomSession={deleteClassRoomSession}
              classEntryCount={selectedClassEntryCount || classEntryCount}
            />
            <StudentRosterPanel
              selectedClass={selectedClass}
              selectedClassRoom={selectedClassRoom}
              students={students}
              classRoomScores={selectedClassRoomScores}
              studentBulkText={studentBulkText}
              setStudentBulkText={setStudentBulkText}
              handleBulkAddStudents={handleBulkAddStudents}
              handleDeleteStudent={handleDeleteStudent}
              handleRegenerateStudentPin={handleRegenerateStudentPin}
              handleResetStudentPin={handleResetStudentPin}
              handleResetClassStudentPins={handleResetClassStudentPins}
              handleSyncPublicRoster={handleSyncPublicRoster}
            />
          </div>
        )}

        {activeSection === 'records' && (
          <>
            <HallOfFamePanel
              monthKey={hallOfFameMonthKey}
              setMonthKey={setHallOfFameMonthKey}
              hallOfFame={hallOfFame}
              monthlyScores={monthlyScores}
              scoreCount={hallOfFameScoreCount}
              savedAt={hallOfFameSavedAt}
              onRefresh={refreshHallOfFame}
              canRefreshToday={canRefreshHallOfFameToday}
              isLoading={isHallOfFameLoading}
              error={hallOfFameError}
              onGrantTitles={grantHallOfFameTitles}
              onRevokeTitles={revokeHallOfFameTitles}
              isTitleBatchUpdating={isHallTitleBatchUpdating}
              titlesReady={hallOfFameTitlesReady}
            />

            <AnnouncementManagementPanel
              handleSaveAnnouncement={handleSaveAnnouncement}
              annTitle={annTitle}
              setAnnTitle={setAnnTitle}
              annContent={annContent}
              setAnnContent={setAnnContent}
              annIsAlert={annIsAlert}
              setAnnIsAlert={setAnnIsAlert}
              editingAnnId={editingAnnId}
              announcements={announcements}
              editAnnouncement={editAnnouncement}
              handleDeleteAnnouncement={handleDeleteAnnouncement}
              cancelEditAnnouncement={cancelEditAnnouncement}
            />
          </>
        )}

        {activeSection === 'growth' && <TypingGrowthPanel classes={classes} authorize={authorizeGrowth} />}

        {activeSection === 'shop' && (
          <ShopPointManagementPanel
            classes={classes}
            selectedClassId={selectedClassId}
            setSelectedClassId={setSelectedClassId}
            students={students}
            shopPurchases={shopPurchases}
            handleSetStudentPoints={handleSetStudentPoints}
            handleGrantClassPoints={handleGrantClassPoints}
            isClassPointsGranting={isClassPointsGranting}
            handleAdjustStudentPoints={handleAdjustStudentPoints}
            handleGrantStudentCosmetic={handleGrantStudentCosmetic}
            handleRemoveStudentCosmetic={handleRemoveStudentCosmetic}
            handleResetStudentCosmetics={handleResetStudentCosmetics}
            shopItems={shopItems}
            handleSaveShopItem={handleSaveShopItem}
            handleDeleteShopItem={handleDeleteShopItem}
          />
        )}

        {activeSection === 'quizzes' && (
          <QuizManagementPanel
            handleSaveQuiz={handleSaveQuiz}
            quizQuestion={quizQuestion}
            setQuizQuestion={setQuizQuestion}
            quizOptions={quizOptions}
            setQuizOptions={setQuizOptions}
            quizAnswer={quizAnswer}
            setQuizAnswer={setQuizAnswer}
            quizzes={quizzes}
            handleDeleteQuiz={handleDeleteQuiz}
          />
        )}

        {activeSection === 'assessments' && (
          <AssessmentManagementPanel classes={classes} />
        )}

        {activeSection === 'words' && (
          <WordManagementPanel
            wordText={wordText}
            setWordText={setWordText}
            wordLanguage={wordLanguage}
            setWordLanguage={setWordLanguage}
            words={words}
            handleSaveWord={handleSaveWord}
            handleDeleteWord={handleDeleteWord}
          />
        )}

        {activeSection === 'games' && (
          <GameAvailabilityPanel closedGames={closedGames} gameLinks={gameLinks} loadError={gameAvailabilityError} onAdd={onAddGameLink} onChange={onGameAvailabilityChange} />
        )}

        {activeSection === 'duels' && (
          <TeacherDuelHistoryPanel
            records={duelHistoryRecords}
            isLoading={duelHistoryLoading}
            hasMore={duelHistoryHasMore}
            error={duelHistoryError}
            onLoadMore={loadMoreDuelHistory}
            onRefresh={refreshDuelHistory}
          />
        )}

        {activeSection === 'duelLive' && (
          <TeacherDuelLivePanel
            duels={liveDuels}
            selectedDuelId={selectedLiveDuelId}
            setSelectedDuelId={setSelectedLiveDuelId}
            selectedDuel={selectedLiveDuel}
            scores={selectedLiveScores}
            currentTime={currentTime}
            isLoading={liveDuelsLoading}
            error={liveDuelsError}
            detailError={liveDuelDetailError}
            finalizingDuelId={finalizingLiveDuelId}
            onFinalizeSelected={finalizeSelectedLiveDuel}
            onCancelAll={cancelAllLiveDuels}
            isCancellingAll={isCancellingAllLiveDuels}
            duelEnabled={duelEnabled}
            availabilityLoading={duelAvailabilityLoading}
            availabilityError={duelAvailabilityError}
            onToggleAvailability={toggleDuelAvailability}
            isUpdatingAvailability={isUpdatingDuelAvailability}
          />
        )}
      </div>
    </div>
  );
}
